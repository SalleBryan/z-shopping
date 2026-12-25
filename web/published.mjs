// What a shop changed by itself since it was set up (src/data/settings.json),
// laid over its files in src/shops/<shop>/: pages and islands go on importing
// "@shop/returns.json" and find the published values in it.
//
// A build asks the shop's API for them. `astro dev` has no API: there, what is
// published in the preview is kept in a file, and taken up at once.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { drawEmblem } from './src/lib/emblem.mjs';
import { themeCss } from './src/lib/theme.mjs';

/** @typedef {{ version: number, values: Record<string, unknown>, photos?: Record<string, string> }} Published `photos`: where to load each one it names */

/** @type {Published} */
const NOTHING = { version: 0, values: {} };

/**
 * A shop's file with what was published over it; null takes a setting away.
 * @param {string} name such as "returns"
 * @param {Record<string, unknown>} file
 * @param {Published['values']} values
 */
export function withPublished(name, file, values) {
  const out = { ...file };
  for (const [field, value] of Object.entries(values)) {
    const [of, setting] = field.split('.');
    if (of !== name || !setting) continue;
    if (value === null) delete out[setting];
    else out[setting] = value;
  }
  return out;
}

/** Where the site has the picture of an emblem (src/pages/emblem/[photo].webp.ts). @param {string} photo */
const pictureAt = (photo) => `/emblem/${photo}.webp`;

/**
 * The shop's look with what was published over it: theme.css when it chose another colour, emblem.svg when it chose another emblem.
 * Nothing for a file that stays as it is.
 * @param {string} file
 * @param {{ themeSeed: string }} shop its shop.json as written
 * @param {Published['values']} values
 */
export function dressed(file, shop, values) {
  const seed = /** @type {string} */ (values['shop.themeSeed'] ?? shop.themeSeed);
  // Its own theme.css may have been adjusted by hand, so it stays with the colour it was made for.
  if (file === 'theme.css') return seed.toUpperCase() === shop.themeSeed.toUpperCase() ? undefined : themeCss(seed, `Generated from ${seed}.`);
  const emblem = /** @type {import('./src/lib/emblem.mjs').Emblem | null | undefined} */ (values['shop.emblem']);
  if (file === 'emblem.svg' && emblem) return drawEmblem(emblem, seed, 'photo' in emblem ? pictureAt(emblem.photo) : '');
}

/**
 * A build that cannot tell what the shop changed must not go out with what it
 * was before, so it stops; the site stays as it is.
 * @param {string} url
 * @param {string} what
 * @param {(res: Response) => Promise<unknown>} [take]
 * @returns {Promise<unknown>}
 */
export async function ask(url, what, take = (res) => res.json()) {
  let why;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((done) => setTimeout(done, 2000 * i));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) return await take(res);
      why = `it answered ${res.status}`;
    } catch (e) {
      why = String(e);
    }
  }
  throw new Error(`Could not read ${what} from ${url.split('?')[0]}: ${why}`);
}

/**
 * Asked once, as the build starts.
 * @param {string | undefined} apiUrl
 * @returns {Promise<Published>}
 */
export async function askPublished(apiUrl) {
  return apiUrl ? withTerms(/** @type {Published} */ (await ask(`${apiUrl.replace(/\/$/, '')}/settings`, "the shop's published settings"))) : NOTHING;
}

/**
 * The shop's plan and whether the platform suspended it (infra/functions/terms.py) come beside what it published, and are laid over shop.json like it.
 * @param {Published & { plan?: string, suspended?: boolean }} answer
 * @returns {Published}
 */
export function withTerms({ plan, suspended, ...published }) {
  return { ...published, values: { ...published.values, ...(plan ? { 'shop.plan': plan } : {}), ...(suspended ? { 'shop.suspended': true } : {}) } };
}

/** As many products as the API gives at once (infra/functions/stock.py). */
const PER_REQUEST = 100;

/**
 * The price of these products now, and which of them are off sale.
 * @param {string | undefined} apiUrl
 * @param {string[]} ids
 * @returns {Promise<Record<string, { price: number, hidden?: boolean }>>}
 */
export async function askOffers(apiUrl, ids) {
  if (!apiUrl) return {};
  const parts = Array.from({ length: Math.ceil(ids.length / PER_REQUEST) }, (_, i) => ids.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST));
  const answers = await Promise.all(parts.map((part) => ask(`${apiUrl.replace(/\/$/, '')}/availability?ids=${part.join(',')}`, "the shop's prices")));
  return Object.assign({}, ...answers.map((a) => /** @type {{ products: object }} */ (a).products));
}

/**
 * @param {{ shopDir: string, published?: Published, devFile?: string, homeChanged?: () => void }} options published for a build, the others for `astro dev`
 * @returns {import('vite').Plugin}
 */
export function publishedSettings({ shopDir, published, devFile, homeChanged }) {
  const now = () => published ?? (devFile && existsSync(devFile) ? /** @type {Published} */ (JSON.parse(readFileSync(devFile, 'utf8'))) : NOTHING);
  const folder = resolve(shopDir).replaceAll('\\', '/');
  const VERSION = 'virtual:settings-version';
  /** @param {string} id */
  const nameOf = (id) => {
    const path = id.split('?')[0]?.replaceAll('\\', '/') ?? '';
    return path.startsWith(`${folder}/`) && !id.includes('?') ? path.slice(folder.length + 1).match(/^(\w+)\.json$/)?.[1] : undefined;
  };
  /** The files of its look, whichever way they are asked for; "?drawn" is for the page that needs them as written. @param {string} id */
  const lookOf = (id) => {
    const [path = '', asked = ''] = id.replaceAll('\\', '/').split('?');
    const file = path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : '';
    return ['theme.css', 'emblem.svg'].includes(file) && !/(^|&)drawn(&|$)/.test(asked) ? { file, raw: /(^|&)raw(&|$)/.test(asked) } : undefined;
  };
  return {
    name: 'published-settings',
    enforce: 'pre',
    resolveId: (id) => (id === VERSION ? `\0${VERSION}` : undefined),
    load(id) {
      if (id === `\0${VERSION}`) return `export default ${now().version};`;
      const { values } = now();
      const look = lookOf(id);
      if (look) {
        const text = dressed(look.file, JSON.parse(readFileSync(resolve(shopDir, 'shop.json'), 'utf8')), values);
        return text === undefined ? undefined : look.raw ? `export default ${JSON.stringify(text)};` : text;
      }
      const name = nameOf(id);
      if (!name || !Object.keys(values).some((field) => field.startsWith(`${name}.`))) return;
      return JSON.stringify(withPublished(name, JSON.parse(readFileSync(id, 'utf8')), values));
    },
    configureServer(server) {
      if (!devFile) return;
      // The preview publishes here; the next page that opens has it.
      server.middlewares.use('/__dev/published', (req, res) => {
        if (req.method !== 'POST') return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(now()));
        let body = '';
        req.on('data', (part) => (body += part));
        req.on('end', () => {
          const given = /** @type {Published} */ (JSON.parse(body));
          const homeOf = (/** @type {Published} */ p) => JSON.stringify(Object.entries(p.values).filter(([field]) => field.startsWith('home.')).sort());
          if (homeOf(given) !== homeOf(now())) homeChanged?.();
          // Nearly every module reads a shop's files, so taking up a change is slow.
          if (JSON.stringify(given) === JSON.stringify(now())) return void res.writeHead(204).end();
          if (given.version || Object.keys(given.values).length) {
            mkdirSync(dirname(devFile), { recursive: true });
            writeFileSync(devFile, JSON.stringify(given));
          } else rmSync(devFile, { force: true });
          for (const environment of Object.values(server.environments)) {
            const { moduleGraph } = environment;
            for (const [id, module] of moduleGraph.idToModuleMap) if (nameOf(id) || lookOf(id) || id === `\0${VERSION}`) moduleGraph.invalidateModule(module);
            // Pages are built in a runner that keeps what it has read.
            if (environment.name !== 'client') environment.hot.send({ type: 'full-reload' });
          }
          res.writeHead(204).end();
        });
      });
    },
  };
}
