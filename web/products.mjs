// The products a shop's staff added or edited since it was set up, laid over
// src/shops/<shop>/products.json, and its home page as they arranged it, laid
// over home.json: src/content.config.ts reads each as one.
//
// A build asks the shop's API for them and copies their photos into the site,
// so they are resized and served like any other. `astro dev` has no API: what
// is published in the preview, and the photos sent there, are kept in .astro/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ask, withPublished } from './published.mjs';
import { SHOP_DIR } from './shop.mjs';

/**
 * As the API keeps one (infra/functions/pieces.py): each photo is a file of the shop (`src`) or one that was sent (`photo`).
 * @typedef {{ id: string, edition: number, price: number, name: Record<string, string>, colors: { id: string, label: Record<string, string> }[],
 *   images: { src?: string, photo?: string, alt?: Record<string, string>, color?: string }[], [more: string]: unknown }} Edited
 */

/** Where the content config finds them; nothing when only types are checked. */
const PLACE = 'SHOP_EDITED_PRODUCTS';
/** The file with the settings the shop published (published.mjs). */
const PUBLISHED = 'SHOP_PUBLISHED_SETTINGS';
/** Set on the dev server only. */
const SAMPLES = 'SHOP_SAMPLE_MEASURES';
/** @param {string} shop @param {'build' | 'dev'} what */
const place = (shop, what) => `.astro/edited-${shop}-${what}`;
const NAME = /^[0-9a-f]{32}$/;
/** What the file is, by how it begins. @param {Buffer} bytes */
const kindOf = (bytes) => (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'jpg' : bytes.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : undefined);

/** @param {string} dir @returns {{ products: Edited[], photos: Record<string, string> }} */
const read = (dir) => (existsSync(join(dir, 'products.json')) ? JSON.parse(readFileSync(join(dir, 'products.json'), 'utf8')) : { products: [], photos: {} });
/** @param {string} dir @param {{ products: Edited[], photos: Record<string, string> }} all */
function write(dir, all) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'products.json'), JSON.stringify(all));
}

/** The file of a photo that is there. @param {string} dir @param {string} photo */
const fileOf = (dir, photo) => (NAME.test(photo) ? ['webp', 'jpg'].map((k) => `${photo}.${k}`).find((name) => existsSync(join(dir, name))) : undefined);

/** Keeps a photo, and says under which file name; nothing when it is not one. @param {string} dir @param {string} photo @param {Buffer} bytes */
function keepPhoto(dir, photo, bytes) {
  const kind = kindOf(bytes);
  if (!NAME.test(photo) || !kind) return undefined;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${photo}.${kind}`), bytes);
  return `${photo}.${kind}`;
}

/** Astro's own, for the pictures it does not see. @type {typeof import('sharp')} */
const sharp = (...given) => createRequire(createRequire(import.meta.url).resolve('astro/package.json'))('sharp')(...given);

/** Whether the photo can be read to its end: resizing one that cannot would stop the build. @param {Buffer} bytes */
async function readable(bytes) {
  return sharp(bytes).resize(16).toBuffer().then(() => true, () => false);
}

/**
 * A photo that was sent, as a WebP no larger than `side`; nothing when it is not there.
 * @param {string} photo
 * @param {number} side
 * @returns {Promise<Buffer | undefined>}
 */
export async function sentPhoto(photo, side) {
  const dir = process.env[PLACE];
  const file = dir && fileOf(dir, photo);
  return file ? sharp(join(dir, file)).resize(side, side, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer() : undefined;
}

/**
 * Asks the API, before a build. A photo that does not load stops it; one that cannot be read is left out.
 * @param {string | undefined} apiUrl
 * @param {string} shop
 * @param {import('./published.mjs').Published} published with where to load the photos it names
 */
export async function askEdited(apiUrl, shop, published) {
  const dir = place(shop, 'build');
  /** @type {{ products: Edited[], photos: Record<string, string> }} */
  const all = { products: [], photos: {} };
  if (apiUrl) {
    const given = /** @type {{ products: Edited[], photos: Record<string, string> }} */ (await ask(`${apiUrl.replace(/\/$/, '')}/catalogue`, "the shop's products"));
    all.products = given.products;
    const before = read(dir).photos;
    const wanted = Object.entries({ ...given.photos, ...published.photos });
    // A few at a time.
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let next = wanted.shift(); next; next = wanted.shift()) {
        const [photo, url] = next;
        const had = before[photo];
        if (had && existsSync(join(dir, had))) {
          all.photos[photo] = had;
          continue;
        }
        const bytes = /** @type {Buffer} */ (await ask(url, 'a photo', async (res) => Buffer.from(await res.arrayBuffer())));
        const file = (await readable(bytes)) ? keepPhoto(dir, photo, bytes) : undefined;
        if (file) all.photos[photo] = file;
        else console.warn(`The photo ${photo} cannot be read, so the site is built without it.`);
      }
    }));
  }
  // An emblem whose picture cannot be read leaves its place to the one the shop started with.
  const emblem = /** @type {{ photo?: string } | null | undefined} */ (published.values['shop.emblem']);
  if (emblem?.photo && !all.photos[emblem.photo]) delete published.values['shop.emblem'];
  write(dir, all);
  process.env[PLACE] = dir;
  process.env[PUBLISHED] = join(dir, 'published.json');
  writeFileSync(join(dir, 'published.json'), JSON.stringify(published));
}

/**
 * The shop's products with what was published over them. `up` is the way from the shop's folder to web/.
 * @param {{ id: string, images: { src: string }[], [more: string]: unknown }[]} files
 * @param {{ products: Edited[], photos: Record<string, string> }} edited
 * @param {string} photosAt
 */
export function withEdited(files, edited, photosAt) {
  const known = new Set(files.flatMap((p) => p.images.map((i) => i.src)));
  const changed = new Map(edited.products.map((e) => {
    const images = e.images.flatMap(({ photo, src, alt, color }) => {
      const file = photo ? edited.photos[photo] && `${photosAt}/${edited.photos[photo]}` : src && known.has(src) ? src : undefined;
      if (!file) return [];
      const shade = e.colors.find((c) => c.id === color)?.label;
      const words = Object.fromEntries(Object.entries(e.name).map(([language, name]) => [language, shade?.[language] ? `${name}, ${shade[language]}` : name]));
      return [{ src: file, alt: alt ?? words, ...(color ? { color } : {}) }];
    });
    return [e.id, { ...e, images }];
  }));
  const out = files.map((p) => {
    const e = changed.get(p.id);
    changed.delete(p.id);
    if (!e) return p;
    // Without a photo left that can be shown, the ones it had stay. Its price is asked for apart, with the others (published.mjs).
    const { tag: _tag, measures: _measures, ...kept } = p;
    return { ...kept, ...e, price: p.price, images: e.images.length ? e.images : p.images };
  });
  return [...out, ...[...changed.values()].filter((e) => e.images.length)];
}

/** On the dev server, the invented measurements of persona.json, to look at the pages with; never in a build. @param {{ id: string }[]} files */
const sampled = (files) => {
  if (!process.env[SAMPLES]) return files;
  // A new shop has none.
  const { measures = {} } = JSON.parse(readFileSync(join(SHOP_DIR, 'persona.json'), 'utf8'));
  return files.map((p) => (measures[p.id] ? { measures: measures[p.id], ...p } : p));
};

/** Reads products.json for src/content.config.ts. @param {string} text */
export function parseProducts(text) {
  const files = JSON.parse(text);
  const dir = process.env[PLACE];
  // src/shops/<shop>/products.json is three folders down.
  return dir ? withEdited(sampled(files), read(dir), `../../../${dir}`) : files;
}

/** @typedef {{ category: string, image: { src?: string, photo?: string } }} Pictured */
/**
 * The shop's home page with what was published over it, and each photo as a file. One that is not there leaves its place to the shop's first one.
 * @param {{ cover: Pictured, tiles: Pictured[], [more: string]: unknown }} file
 * @param {Record<string, unknown>} values
 * @param {(image: Pictured['image']) => string | undefined} place
 */
export function homeWith(file, values, place) {
  const home = /** @type {typeof file} */ (withPublished('home', file, values));
  /** @param {Pictured} now @param {Pictured} first */
  const pictured = (now, first) => ({ ...now, image: place(now.image) ?? place(first.image) });
  return { ...home, id: 'home', cover: pictured(home.cover, file.cover), tiles: home.tiles.map((x, i) => pictured(x, file.tiles[i] ?? file.cover)) };
}

/** Reads home.json for src/content.config.ts. @param {string} text */
export function parseHome(text) {
  const [dir, published] = [process.env[PLACE], process.env[PUBLISHED]];
  const { values } = published && existsSync(published) ? JSON.parse(readFileSync(published, 'utf8')) : { values: {} };
  return [
    homeWith(JSON.parse(text), values, ({ src, photo }) => {
      if (src) return existsSync(join(SHOP_DIR, src)) ? src : undefined;
      const file = dir && photo && fileOf(dir, photo);
      return file ? `../../../${dir}/${file}` : undefined;
    }),
  ];
}

/** @param {import('node:http').IncomingMessage} req @returns {Promise<Buffer>} */
const body = (req) => new Promise((done, failed) => {
  /** @type {Buffer[]} */
  const parts = [];
  req.on('data', (part) => parts.push(part)).on('end', () => done(Buffer.concat(parts))).on('error', failed);
});

let stale = false;
/** The home page has to be read again, on the dev server. */
export const homeChanged = () => void (stale = true);

/**
 * The part of the API the preview needs, on the dev server only: it takes photos and shows them, and has the pages read what is published.
 * @param {string} shop
 * @param {string | undefined} published the file with the settings published there
 * @returns {import('astro').AstroIntegration}
 */
export function editedInPreview(shop, published) {
  const dir = place(shop, 'dev');
  return {
    name: 'edited-in-preview',
    hooks: {
      'astro:config:setup': ({ command }) => {
        if (command !== 'dev') return;
        process.env[PLACE] = dir;
        process.env[SAMPLES] = '1';
        if (published) process.env[PUBLISHED] = published;
      },
      'astro:server:setup': ({ server, refreshContent }) => {
        server.middlewares.use('/__dev/photo/', async (req, res) => {
          const photo = (req.url ?? '').replace(/^\/|\?.*$/g, '');
          if (req.method === 'POST') return void res.writeHead(keepPhoto(dir, photo, await body(req)) ? 204 : 400).end();
          const file = fileOf(dir, photo);
          if (!file) return void res.writeHead(404).end();
          res.writeHead(200, { 'content-type': file.endsWith('jpg') ? 'image/jpeg' : 'image/webp', 'cache-control': 'max-age=31536000' }).end(readFileSync(join(dir, file)));
        });
        server.middlewares.use('/__dev/catalogue', async (req, res) => {
          const products = /** @type {Edited[]} */ (JSON.parse((await body(req)).toString('utf8')));
          if (JSON.stringify(products) !== JSON.stringify(read(dir).products)) {
            const photos = products.flatMap((p) => p.images.flatMap((i) => i.photo ?? []));
            write(dir, { products, photos: Object.fromEntries(photos.flatMap((p) => (fileOf(dir, p) ? [[p, /** @type {string} */ (fileOf(dir, p))]] : []))) });
            stale = true;
          }
          res.writeHead(204).end();
        });
        // Reading them again reloads every open page, so it waits until someone looks at the shop.
        server.middlewares.use(async (req, _res, next) => {
          if (stale && req.headers.accept?.includes('text/html') && !req.url?.includes('/admin/')) {
            stale = false;
            await refreshContent?.({ loaders: ['file-loader'] });
          }
          next();
        });
      },
    },
  };
}
