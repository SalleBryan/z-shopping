// The site's service worker, served as /sw.js (src/pages/sw.js.ts) with the
// rules of src/data/connection.json in place of __RULES__. It keeps what a
// shopper opened, so that it opens again without a connection, and makes
// photos lighter when they ask for that. It never touches the shop's API:
// orders, accounts and stock always come from the server.
/* global self, caches, fetch, Response, URL, setTimeout */
const RULES = __RULES__;
const PAGES = 'shop-pages';
const PHOTOS = 'shop-photos';
const FILES = 'shop-files';
/** What the shopper asked for, since a worker cannot read localStorage. */
const SAID = 'shop-said';
/** The pages kept from the first visit, with all they need; one set per build. */
const KEPT = `shop-kept-${RULES.build}`;
/** When a copy was put aside. */
const AT = 'x-kept-at';

const PHOTO = /\.(?:webp|avif|jpe?g|png)$/;
/** Files named after what is in them never change. */
const fixed = (url) => url.pathname.startsWith('/_astro/') || url.searchParams.has('v');
const language = (path) => RULES.locales.find((l) => path.startsWith(`/${l}/`));
const keepable = (path) => !RULES.never.some((part) => path.replace(/^\/[^/]+/, '').startsWith(part) || path.startsWith(part));

/** For what the page already fetched: the browser still has it, so it costs nothing. */
const HELD = { cache: 'force-cache' };

/** The same page with smaller photos: browsers pick them by `sizes`, so nothing larger is ever asked for. */
const lighter = (html, width) =>
  html.replace(/<img\b[^>]*>/g, (tag) => tag.replace(/ sizes="([^"]*)"/, (all, sizes) => (/vw|rem/.test(sizes) ? ` sizes="${width}" data-sizes="${sizes}"` : all)));

/** Photos of one picture differ only by what follows its name: another size will do when there is no connection. */
const picture = (path) => path.replace(/_[^_/]+$/, '');

async function put(name, key, response, most) {
  const cache = await caches.open(name);
  const headers = new Headers({ 'content-type': response.headers.get('content-type') ?? '', [AT]: String(Date.now()) });
  // Taken out first, so that what was just used is the last to go.
  await cache.delete(key);
  await cache.put(key, new Response(response.body, { headers }));
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - most)).map((k) => cache.delete(k)));
}

const from = async (name, key) => (await caches.open(name)).match(key, { ignoreVary: true });

/** The width photos should have, or nothing when the shopper wants them whole. */
async function saving() {
  const said = await from(SAID, '/saver');
  const width = said ? await said.text() : '';
  return /^\d{1,3}px$/.test(width) ? width : '';
}

/** A page as this shopper should get it: with the time it was kept, if it is a copy, and lighter if they asked. */
async function dressed(response, keptAt) {
  const width = await saving();
  if (!keptAt && !width) return response;
  let html = await response.text();
  if (keptAt) html = html.replace('<html', `<html data-kept="${keptAt}"`);
  if (width) html = lighter(html, width);
  return new Response(html, { status: response.status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

/** The page of the shop's own that says there is no connection, in the language of the one asked for. */
async function instead(path) {
  const page = await from(KEPT, `/${language(path) ?? RULES.locales[0]}/offline/`);
  return page ? dressed(page) : Response.error();
}

async function page(event, path) {
  const kept = keepable(path);
  const asked = (async () => {
    const response = (await event.preloadResponse) || (await fetch(event.request));
    if (kept && response.ok && response.type === 'basic' && !response.redirected) event.waitUntil(put(PAGES, path, response.clone(), RULES.keep.pages).catch(() => {}));
    return response;
  })();
  const copy = kept ? ((await from(PAGES, path)) ?? (await from(KEPT, path))) : undefined;
  if (!copy) return asked.then((r) => (r.ok ? dressed(r) : r)).catch(() => instead(path));
  const late = new Promise((done) => setTimeout(done, RULES.waitSeconds * 1000));
  const first = await Promise.race([asked.catch(() => undefined), late]);
  // A slow answer still arrives, and is there for the next time.
  event.waitUntil(asked.catch(() => {}));
  return first ? (first.ok ? dressed(first) : first) : dressed(copy, copy.headers.get(AT) ?? '1');
}

async function file(event, url) {
  const photo = PHOTO.test(url.pathname);
  const known = await caches.match(event.request, { ignoreVary: true });
  if (known) return known;
  try {
    const response = await fetch(event.request);
    if (response.ok && response.type === 'basic') event.waitUntil(put(photo ? PHOTOS : FILES, url.href, response.clone(), photo ? RULES.keep.photos : RULES.keep.files).catch(() => {}));
    return response;
  } catch {
    if (!photo) return Response.error();
    const cache = await caches.open(PHOTOS);
    const same = (await cache.keys()).filter((k) => picture(new URL(k.url).pathname) === picture(url.pathname));
    const sizes = await Promise.all(same.map(async (k) => (await cache.match(k)).blob()));
    const best = sizes.sort((a, b) => b.size - a.size)[0];
    return best ? new Response(best) : Response.error();
  }
}

/** Small files whose name stays when they change: the newest there is. */
async function newest(event, url) {
  try {
    const response = await fetch(event.request);
    if (response.ok && response.type === 'basic') event.waitUntil(put(FILES, url.href, response.clone(), RULES.keep.files).catch(() => {}));
    return response;
  } catch {
    return (await from(FILES, url.href)) ?? (await from(KEPT, url.pathname)) ?? Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') event.respondWith(page(event, url.pathname));
  else if (fixed(url)) event.respondWith(file(event, url));
  else if (['image', 'font', 'script', 'style'].includes(request.destination) || url.pathname.endsWith('/search-index.json')) event.respondWith(newest(event, url));
});

/** Everything a page of ours needs to run: the scripts and styles it names, and those they start with. */
async function needs(text, got = new Map()) {
  const names = [...text.matchAll(/\/_astro\/[\w.$~-]+\.(?:js|css)|(?<=(?:from|import)\s*["']\.\/)[\w.$~-]+\.js/g)].map(([name]) => (name.startsWith('/') ? name : `/_astro/${name}`));
  await Promise.all(
    [...new Set(names)].map(async (name) => {
      if (got.has(name)) return;
      got.set(name, undefined);
      const response = (await caches.match(name)) ?? (await fetch(name, HELD));
      if (!response.ok) throw new Error(name);
      got.set(name, response.clone());
      if (name.endsWith('.js')) await needs(await response.text(), got);
    }),
  );
  return got;
}

async function keepLanguage(lang) {
  const kept = await caches.open(KEPT);
  if (await kept.match(`/${lang}/offline/`)) return;
  const pages = await Promise.all(RULES.always.map(async (path) => [`/${lang}${path}`, await fetch(`/${lang}${path}`, { cache: 'no-cache' })]));
  if (pages.some(([, r]) => !r.ok || r.redirected)) throw new Error(lang);
  const got = new Map();
  for (const [path, r] of pages) if (!path.endsWith('.json')) await needs(await r.clone().text(), got);
  await Promise.all([...got].map(([name, r]) => kept.put(name, r)));
  // The pages last: they are there only with all they need.
  for (const [path, r] of pages.reverse()) await kept.put(path, new Response(r.body, { headers: { 'content-type': r.headers.get('content-type') ?? '', [AT]: String(Date.now()) } }));
}

const ours = async () => (await caches.keys()).filter((name) => name.startsWith('shop-'));

self.addEventListener('install', (event) => {
  self.skipWaiting();
  if (!RULES.worker) return;
  event.waitUntil(
    (async () => {
      // The languages in use: those kept for the build before, and those of the pages open now.
      const old = await Promise.all((await ours()).filter((name) => name.startsWith('shop-kept-')).map(async (name) => (await (await caches.open(name)).keys()).map((k) => new URL(k.url).pathname)));
      const open = (await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })).map((c) => new URL(c.url).pathname);
      const used = new Set([...old.flat(), ...open].map(language).filter(Boolean));
      await Promise.all([...used].map(keepLanguage));
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const stale = (await ours()).filter((name) => !RULES.worker || (name.startsWith('shop-kept-') && name !== KEPT));
      await Promise.all(stale.map((name) => caches.delete(name)));
      if (!RULES.worker) return self.registration.unregister();
      await self.registration.navigationPreload?.enable();
      await self.clients.claim();
    })(),
  );
});

/** The first page somebody opens came before the worker did, and is often the one they were sent: it is kept with its photos. */
async function keepFirst(page, photos) {
  const path = new URL(page).pathname;
  if (!keepable(path) || !language(path) || (await from(PAGES, path))) return;
  const response = await fetch(path, HELD);
  if (!response.ok || response.redirected) return;
  await put(PAGES, path, response, RULES.keep.pages);
  for (const href of photos.slice(0, RULES.keep.photos)) {
    const url = new URL(href, page);
    if (url.origin !== self.location.origin || !fixed(url) || !PHOTO.test(url.pathname) || (await caches.match(url.href))) continue;
    const photo = await fetch(url.href, HELD);
    if (photo.ok) await put(PHOTOS, url.href, photo, RULES.keep.photos);
  }
}

// A page says which language it is in, for shoppers who change it, and what it shows.
self.addEventListener('message', (event) => {
  const { keep, photos } = event.data ?? {};
  if (!RULES.worker || !RULES.locales.includes(keep)) return;
  event.waitUntil(keepLanguage(keep).catch(() => {}));
  if (event.source?.url && Array.isArray(photos)) event.waitUntil(keepFirst(event.source.url, photos).catch(() => {}));
});
