// The files a new shop starts with (`pnpm shop:new`, scripts/shop-new.mjs).
// It has nothing to sell yet: its owner adds the products, and until the first
// one is published the site says that it opens soon.
import countryToCurrency from 'country-to-currency';
import starts from './src/data/new-shop.json' with { type: 'json' };
import locales from './src/data/locales.json' with { type: 'json' };
import markets from './src/data/markets.json' with { type: 'json' };
import plans from './src/data/plans.json' with { type: 'json' };
import ratesFile from './src/data/rates.json' with { type: 'json' };
import settings from './src/data/settings.json' with { type: 'json' };
import taxonomy from './src/data/taxonomy.json' with { type: 'json' };
import wallets from './src/data/wallets.json' with { type: 'json' };
import { drawEmblem } from './src/lib/emblem.mjs';
import { shadesOf, themeCss } from './src/lib/theme.mjs';

/**
 * As they are typed. `languages` are separated by commas, the first one being the default.
 * @typedef {{ id: string, name: string, country: string, delivery: string, languages?: string, plan?: string, colour?: string, letters?: string, currency?: string, days?: string, url?: string }} Answers
 */

const EMBLEM = settings.fields['shop.emblem'];
/** @param {string} country */
const currencyOf = (country) => /** @type {Record<string, string>} */ ({ ...countryToCurrency, ...markets.countries })[country];
/** The first letters of its first two words. @param {string} name */
export const lettersOf = (name) => (name.match(/[\p{L}\p{Nd}]+/gu) ?? []).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
/** The language most spoken there, when the site has it. @param {string} country */
export function languagesOf(country) {
  const first = new Intl.Locale(`und-${country}`).maximize().language;
  const all = locales.map((l) => l.id);
  return [...all].sort((a, b) => Number(b === first) - Number(a === first));
}

/** What is wrong with the answers, one line each. @param {Answers} given */
export function problemsIn(given) {
  const { id, name, country, delivery, languages, plan, colour, letters, currency, days, url } = given;
  const known = locales.map((l) => l.id);
  const paidIn = currency ?? currencyOf(country);
  const [from, to] = (days ?? starts.defaults.deliveryDays).split('-').map(Number);
  return [
    // Names of what runs in the cloud are made from it.
    !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id) || id.length > 30 ? 'id: small letters, digits and single dashes, 30 at most, such as maison-sanaga' : '',
    !name?.trim() || name.trim().length > settings.fields['shop.name'].max ? `name: up to ${settings.fields['shop.name'].max} letters` : '',
    !(country in countryToCurrency) ? 'country: two capitals, such as CM' : '',
    country in countryToCurrency && !(paidIn && paidIn in ratesFile.rates) ? `currency: there is no exchange rate for ${paidIn}; choose one the shop can be paid in` : '',
    !/^\d+$/.test(delivery ?? '') ? "delivery: what it costs in the shop's own country, a whole number in its currency; 0 when it is free" : '',
    languages !== undefined && !(languages && languages.split(',').every((l, i, all) => known.includes(l) && all.indexOf(l) === i)) ? `languages: some of ${known.join(', ')}, separated by commas` : '',
    plan !== undefined && !plans.plans.includes(plan) ? `plan: one of ${plans.plans.join(', ')}` : '',
    colour !== undefined && !/^#[0-9a-f]{6}$/i.test(colour) ? 'colour: such as #8F7456' : '',
    !new RegExp(`^[\\p{L}\\p{Nd}&]{1,${EMBLEM.letters}}$`, 'u').test(letters ?? lettersOf(name ?? '')) ? `letters: up to ${EMBLEM.letters} letters, digits or &, for the emblem` : '',
    !/^\d+-\d+$/.test(days ?? starts.defaults.deliveryDays) || /** @type {number} */ (from) > /** @type {number} */ (to) ? 'days: from the shortest to the longest, such as 1-5' : '',
    url !== undefined && !/^https:\/\/[^/\s]+$/.test(url) ? 'url: such as https://www.example.com' : '',
  ].filter(Boolean);
}

/** The first way to be paid online that works there: a wallet when people have them in the shop's money, else a card. @param {string} country @param {string} currency */
function onlineWay(country, currency) {
  const there = /** @type {Record<string, { currencies: Record<string, number> }>} */ (wallets.countries)[country];
  return there && currency in there.currencies ? { id: 'mobile_money', provider: 'pawapay' } : { id: 'card', provider: 'stripe' };
}

/**
 * Every text file of the shop by its name; its answers must have no problem.
 * @param {Answers} given
 * @returns {Record<string, string>}
 */
export function filesOf({ id, country, delivery, days = starts.defaults.deliveryDays, plan = starts.defaults.plan, colour = starts.defaults.themeSeed, url = `https://${id}.example.com`, ...given }) {
  const name = given.name.trim();
  const languages = given.languages?.split(',') ?? languagesOf(country);
  const currency = given.currency ?? /** @type {string} */ (currencyOf(country));
  const seed = colour.toUpperCase();
  /** Only the languages the shop has, its own first. @param {Record<string, string>} texts */
  const words = (texts) => Object.fromEntries(languages.map((l) => [l, /** @type {string} */ (texts[l]).replace('{name}', name)]));
  const area = country.toLowerCase();
  const [cover, first, second] = /** @type {[string, string, string]} */ (taxonomy.map((c) => c.id));
  const { home } = starts;
  const json = {
    'shop.json': {
      id,
      name,
      description: words(starts.description),
      url,
      plan,
      themeSeed: seed,
      country,
      currency,
      locales: languages.map((l) => ({ id: l, intl: `${l}-${country}` })),
      ...starts.shop,
    },
    'products.json': [],
    'availability.json': [],
    // Its own label, for what it makes or sells without a brand.
    'brands.json': [{ id, name, categories: taxonomy.map((c) => c.id), mark: { emblem: true }, tone: shadesOf(seed)(20, 14), house: true }],
    'shipping.json': {
      _comment: starts.notes.shipping,
      methods: [{ ...starts.delivery, label: words(starts.delivery.label) }],
      areas: [{ id: area, countries: [country], methods: { [starts.delivery.id]: { price: Number(delivery), days: days.split('-').map(Number) } } }],
    },
    'payments.json': { _comment: starts.notes.payments, methods: [onlineWay(country, currency), { id: 'cash', areas: [area] }] },
    'returns.json': { _comment: starts.notes.returns, ...starts.returns },
    // No product is picked: the page shows what there is (src/lib/home.ts).
    'home.json': {
      sections: home.sections,
      cover: { category: cover, eyebrow: words(home.eyebrow), image: { src: './assets/cover.webp' }, focus: 'center' },
      tiles: [
        { category: first, image: { src: './assets/first.webp' } },
        { category: second, image: { src: './assets/second.webp' } },
      ],
      featured: { title: words(home.featured), pieces: [] },
      editorial: { title: words(home.editorial), category: cover, pieces: [] },
      showcase: first,
      footerBrands: [],
      authShowcase: [],
    },
    'persona.json': { address: { name: 'Amina Ngo', country }, cart: [], orders: [], viewed: [], customers: [], team: starts.team, settings: [], products: [], stock: [], drafts: [] },
  };
  return {
    ...Object.fromEntries(Object.entries(json).map(([file, data]) => [file, `${JSON.stringify(data, null, 2)}\n`])),
    'theme.css': themeCss(seed, `${name}'s colours, generated from ${seed} by pnpm shop:new.`),
    'emblem.svg': `${drawEmblem({ ...starts.emblem, letters: (given.letters ?? lettersOf(name)).toUpperCase() }, seed)}\n`,
  };
}

/** The photos of its home page until it sends its own: silk in the colour of the shop, each folded another way. */
export const SILKS = [
  { file: 'assets/cover.webp', width: 1600, height: 1200, fold: 3.3 },
  { file: 'assets/first.webp', width: 900, height: 1100, fold: 2.1 },
  { file: 'assets/second.webp', width: 900, height: 1100, fold: 4.4 },
];

/** Silk as rows of red, green and blue. @param {string} seed @param {{ width: number, height: number, fold: number }} silk */
export function silk(seed, { width, height, fold }) {
  const shade = shadesOf(seed);
  const tones = Array.from({ length: 512 }, (_, i) => {
    const hex = shade(Math.round(24 + 26 * (i / 511)), 5 + 78 * (i / 511) ** 1.5);
    return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  });
  /** How high the cloth lies. @param {number} x @param {number} y */
  const lies = (x, y) => {
    const [cos, sin] = [Math.cos(0.95 + fold / 9), Math.sin(0.95 + fold / 9)];
    const along = x * cos + y * sin;
    const across = y * cos - x * sin + 0.13 * Math.sin(2.6 * along + fold) + 0.045 * Math.sin(7.3 * along + 2 * fold);
    // Folds run together towards one end, as in cloth held up by a corner.
    const run = across * (1 + 0.45 * along);
    return 0.42 * Math.sin(9 * run + fold) + 0.2 * Math.sin(19 * run + 2.1 * along + fold) + 0.06 * Math.sin(41 * run - 4 * along);
  };
  const out = Buffer.alloc(width * height * 3);
  const size = Math.max(width, height);
  for (let i = 0, y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [u, v] = [x / size, y / size];
      const here = lies(u, v);
      // Light from the upper left: the slopes that face it shine, and never burn out.
      const slope = (here - lies(u + 0.0035, v + 0.005)) / 0.0061;
      // A grain too fine to see keeps the soft slopes free of bands.
      const grain = (((x * 7 + y * 13 + ((x * y) % 5) * 3) % 17) - 8) / 900;
      const light = 0.34 + 0.055 * slope + 0.14 * here + 0.2 * Math.max(0, slope / 5.5) ** 2 + grain;
      const tone = /** @type {number[]} */ (tones[Math.round(511 * (1 - Math.exp(-1.45 * Math.max(0, light))))]);
      for (const part of tone) out[i++] = part;
    }
  return out;
}
