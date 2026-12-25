// What a new shop may be, and the files it starts with: for `pnpm shop:new`
// (scripts/shop-new.mjs) and for the console's page (NewShop.tsx).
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
import offsets from './src/data/utc-offsets.json' with { type: 'json' };
import wallets from './src/data/wallets.json' with { type: 'json' };
import { drawEmblem } from './src/lib/emblem.mjs';
import { shadesOf, themeCss } from './src/lib/theme.mjs';

/**
 * As they are typed. `languages` are separated by commas, the first one being the default.
 * @typedef {{ id: string, name: string, country: string, delivery: string, languages?: string, plan?: string, colour?: string, letters?: string, currency?: string, days?: string, url?: string }} Answers
 */

const EMBLEM = settings.fields['shop.emblem'];
const NAME = settings.fields['shop.name'].max;
const AREAS = settings.fields['shipping.areas'];
/** Where a shop can be: wherever the days off and the hours are known. */
export const COUNTRIES = new Set(Object.keys(offsets.countries));
/** @param {string} country */
export const currencyOf = (country) => /** @type {Record<string, string>} */ ({ ...countryToCurrency, ...markets.countries })[country];
/** The first letters of its first two words. @param {string} name */
export const lettersOf = (name) => (name.match(/[\p{L}\p{Nd}]+/gu) ?? []).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase();
/** A short name to start from: the shop's, in small letters without accents. @param {string} name */
export const idOf = (name) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^[-0-9]+/, '').slice(0, starts.limits.id).replace(/-+$/, '');
/** The language most spoken there, when the site has it. @param {string} country */
export function languagesOf(country) {
  const first = new Intl.Locale(`und-${country}`).maximize().language;
  const all = locales.map((l) => l.id);
  return [...all].sort((a, b) => Number(b === first) - Number(a === first));
}

/** The answers with the usual value for each that was left out. @param {Answers} given */
const filled = ({ id, name, country, delivery, languages, plan, colour, letters, currency, days }) => ({
  id,
  name: name ?? '',
  country,
  currency: currency ?? currencyOf(country) ?? '',
  languages: languages ?? (COUNTRIES.has(country) ? languagesOf(country).join() : locales[0]?.id ?? ''),
  plan: plan ?? starts.defaults.plan,
  colour: colour ?? starts.defaults.themeSeed,
  letters: letters ?? lettersOf(name ?? ''),
  delivery: delivery ?? '',
  days: days ?? starts.defaults.deliveryDays,
});

/**
 * Which of the answers cannot be right. The console's API goes by the same rules
 * (infra/functions/new_shop.py); src/lib/new-shop.cases.json holds the examples both are tested with.
 * @param {Answers} given
 * @returns {(keyof Omit<Answers, 'url'>)[]}
 */
export function wrongIn(given) {
  const a = filled(given);
  const known = locales.map((l) => l.id);
  const all = a.languages.split(',');
  const [, from, to] = (a.days.match(/^(\d{1,3})-(\d{1,3})$/) ?? []).map(Number);
  const wrong = {
    id: !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(a.id) || a.id.length > starts.limits.id,
    name: !a.name.trim() || [...a.name.trim()].length > NAME || /\p{C}/u.test(a.name),
    country: !COUNTRIES.has(a.country),
    currency: !(a.currency in ratesFile.rates) && COUNTRIES.has(a.country),
    languages: !all.every((l, i) => known.includes(l) && all.indexOf(l) === i),
    plan: !plans.plans.includes(a.plan),
    colour: !/^#[0-9a-f]{6}$/i.test(a.colour),
    letters: !new RegExp(`^[\\p{L}\\p{Nd}&]{1,${EMBLEM.letters}}$`, 'u').test(a.letters),
    delivery: !/^\d{1,9}$/.test(a.delivery) || Number(a.delivery) > AREAS.amount,
    days: from === undefined || to === undefined || from > to || to > AREAS.days,
  };
  return /** @type {(keyof typeof wrong)[]} */ (Object.keys(wrong)).filter((k) => wrong[k]);
}

/** What is wrong with the answers, one line each, for whoever types them in a terminal. @param {Answers} given */
export function problemsIn(given) {
  const { country, currency, url } = given;
  const wrong = new Set(wrongIn(given));
  const words = {
    // Names of what runs in the cloud are made from it.
    id: `small letters, digits and single dashes, ${starts.limits.id} at most, such as maison-sanaga`,
    name: `up to ${NAME} letters`,
    country: 'two capitals, such as CM',
    currency: `there is no exchange rate for ${currency ?? currencyOf(country)}; choose one the shop can be paid in`,
    delivery: `what it costs in the shop's own country, a whole number in its currency, ${AREAS.amount} at most; 0 when it is free`,
    languages: `some of ${locales.map((l) => l.id).join(', ')}, separated by commas`,
    plan: `one of ${plans.plans.join(', ')}`,
    colour: 'such as #8F7456',
    // Without a name, there are no letters to take from it.
    letters: `up to ${EMBLEM.letters} letters, digits or &, for the emblem`,
    days: `from the shortest to the longest, such as 1-5, ${AREAS.days} at most`,
  };
  return [
    ...Object.entries(words).flatMap(([k, text]) => (wrong.has(/** @type {keyof typeof words} */ (k)) ? [`${k}: ${text}`] : [])),
    ...(url !== undefined && !/^https:\/\/[^/\s]+$/.test(url) ? ['url: such as https://www.example.com'] : []),
  ];
}

/** The first way to be paid online that works there: a wallet when people have them in the shop's money, else a card. @param {string} country @param {string} currency */
export function onlineWay(country, currency) {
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
    'payments.json': { _comment: starts.notes.payments, guests: 'anyone', methods: [onlineWay(country, currency), { id: 'cash', areas: [area] }] },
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
