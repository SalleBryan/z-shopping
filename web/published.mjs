// What a shop changed by itself since it was set up (src/data/settings.json),
// laid over its files in src/shops/<shop>/: pages and islands go on importing
// "@shop/returns.json" and find the published values in it.
//
// A build asks the shop's API for them. `astro dev` has no API: there, what is
// published in the preview is kept in a file, and taken up at once.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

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
  return apiUrl ? /** @type {Published} */ (await ask(`${apiUrl.replace(/\/$/, '')}/settings`, "the shop's published settings")) : NOTHING;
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
  return {
    name: 'published-settings',
    enforce: 'pre',
    resolveId: (id) => (id === VERSION ? `\0${VERSION}` : undefined),
    load(id) {
      if (id === `\0${VERSION}`) return `export default ${now().version};`;
      const { values } = now();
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
          if (given.version) {
            mkdirSync(dirname(devFile), { recursive: true });
            writeFileSync(devFile, JSON.stringify(given));
          } else rmSync(devFile, { force: true });
          for (const environment of Object.values(server.environments)) {
            const { moduleGraph } = environment;
            for (const [id, module] of moduleGraph.idToModuleMap) if (nameOf(id) || id === `\0${VERSION}`) moduleGraph.invalidateModule(module);
            // Pages are built in a runner that keeps what it has read.
            if (environment.name !== 'client') environment.hot.send({ type: 'full-reload' });
          }
          res.writeHead(204).end();
        });
      });
    },
  };
}
