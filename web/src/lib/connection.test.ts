import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import rules from '@/data/connection.json';
import { shop } from '@/lib/shop';
import { headInit } from '@/scripts/head-init.mjs';
import { attemptFor, attemptOver, lightWidth, wantsLight, workerSource } from './connection';

const store = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
};

describe('the data saver', () => {
  const cases: [string | null, object | undefined, boolean][] = [
    [null, undefined, false],
    [null, { saveData: true }, true],
    [null, { effectiveType: '2g' }, true],
    [null, { effectiveType: '4g' }, false],
    ['on', { effectiveType: '4g' }, true],
    ['off', { saveData: true, effectiveType: '2g' }, false],
    ['nonsense', undefined, false],
  ];
  it.each(cases)('chosen %s, connection %o: %s', (choice, connection, light) => {
    expect(wantsLight(choice, connection)).toBe(light);
  });

  it.each(cases)('is settled the same before the page is drawn: %s, %o', (choice, connection, light) => {
    const root = { dataset: {} as Record<string, string> };
    const localStorage = store();
    if (choice) localStorage.setItem('shop:saver', choice);
    const window = { devicePixelRatio: 2 };
    runInNewContext(headInit(shop), {
      window, localStorage, navigator: { vendor: '', connection, languages: [] }, document: { documentElement: root }, Intl, JSON,
      addEventListener() {}, setTimeout() {}, MutationObserver: class { observe() {} },
    });
    expect(!!root.dataset.saver).toBe(light);
  });

  it('asks for photos as wide on every screen', () => {
    for (const density of [1, 2, 2.625, 3]) expect(parseInt(lightWidth(density)) * density).toBeGreaterThanOrEqual(rules.saver.photoPixels);
    expect(lightWidth(2)).toBe('160px');
  });
});

describe('an order sent again', () => {
  beforeEach(() => vi.stubGlobal('localStorage', store()));
  it('is the same attempt for the same order, for a while', async () => {
    const order = { items: [{ productId: 'polo' }], shipping: { address: { line1: 'Rue 12' } } };
    const first = await attemptFor(order, 0);
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(await attemptFor({ ...order }, 60_000)).toBe(first);
    expect(localStorage.getItem('shop:attempt')).not.toContain('Rue');
    expect(await attemptFor(order, rules.attemptMinutes * 60_000)).not.toBe(first);
  });
  it('is another when the bag changed, or when the last one was taken', async () => {
    const first = await attemptFor({ items: [1] });
    expect(await attemptFor({ items: [2] })).not.toBe(first);
    const second = await attemptFor({ items: [1] });
    attemptOver();
    expect(await attemptFor({ items: [1] })).not.toBe(second);
  });
});

/** A browser with a worker in it: caches, the network and the events it gets. */
function browser(site: Record<string, string>, overrides: Partial<typeof rules> = {}, held: Map<string, Map<string, Response>> = new Map(), build = '1') {
  const origin = 'https://shop.test';
  const abs = (key: string | Request | { url: string }) => new URL(typeof key === 'string' ? key : key.url, origin).href;
  const open = async (name: string) => {
    if (!held.has(name)) held.set(name, new Map());
    const kept = held.get(name)!;
    return {
      match: async (key: string | Request) => kept.get(abs(key))?.clone(),
      put: async (key: string | Request, r: Response) => void kept.set(abs(key), new Response(await r.blob(), { headers: r.headers })),
      delete: async (key: string | Request) => kept.delete(abs(key)),
      keys: async () => [...kept.keys()].map((url) => ({ url })),
    };
  };
  const caches = {
    open,
    keys: async () => [...held.keys()],
    delete: async (name: string) => held.delete(name),
    match: async (key: string | Request) => {
      for (const name of held.keys()) {
        const found = await (await open(name)).match(key);
        if (found) return found;
      }
      return undefined;
    },
  };
  const net = { up: true, slow: false, asked: [] as string[] };
  const fetch = async (key: string | { url: string }) => {
    const path = abs(key).slice(origin.length);
    net.asked.push(path);
    if (!net.up) throw new TypeError('Failed to fetch');
    if (net.slow) await new Promise((r) => setTimeout(r, 60));
    const body = site[path.split('?')[0]!];
    const r = new Response(body ?? 'gone', { status: body === undefined ? 404 : 200, headers: { 'content-type': path.endsWith('/') ? 'text/html' : 'text/plain' } });
    Object.defineProperty(r, 'type', { value: 'basic' });
    const clone = r.clone.bind(r);
    r.clone = () => Object.defineProperty(clone(), 'type', { value: 'basic' });
    return r;
  };
  const on: Record<string, (event: object) => void> = {};
  const registration = { unregister: vi.fn(), navigationPreload: { enable: vi.fn() } };
  const self = { addEventListener: (type: string, f: (event: object) => void) => (on[type] = f), location: { origin }, skipWaiting() {}, clients: { claim: async () => {}, matchAll: async () => [{ url: `${origin}/en/` }] }, registration };
  const source = readFileSync('src/scripts/worker.js', 'utf8');
  const made = workerSource(source, build).replace(/^const RULES = (.*);$/m, (_, json: string) => `const RULES = ${JSON.stringify({ ...JSON.parse(json), locales: ['en', 'fr'], waitSeconds: 0.02, ...overrides })};`);
  runInNewContext(made, { self, caches, fetch, Response, Headers, URL, Map, Set, setTimeout, Promise });
  const send = async (type: string, event: object = {}) => {
    const waits: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    on[type]!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p), respondWith: (p: Promise<Response>) => (answer = p) });
    const response = answer && (await answer);
    await Promise.all(waits);
    return response;
  };
  const visit = (path: string) => send('fetch', { request: { method: 'GET', url: origin + path, mode: 'navigate', destination: 'document' } });
  const get = (path: string, destination = 'image') => send('fetch', { request: { method: 'GET', url: origin + path, mode: 'no-cors', destination } });
  return { send, visit, get, net, held, caches, registration, site };
}

const HTML = '<!doctype html><html lang="en"><img class="x" sizes="(min-width: 64rem) 50vw, 100vw" src="/_astro/a.H1_x.webp"><img sizes="80px">';
const SITE = {
  '/en/': `${HTML}home`,
  '/en/products/polo/': `${HTML}polo`,
  '/en/admin/': 'staff',
  '/en/offline/': '<html lang="en">away <script src="/_astro/page.A1.js"></script><link href="/_astro/all.C1.css">',
  '/en/cart/': '<html lang="en">bag <i component-url="/_astro/Bag.B1.js"></i>',
  '/en/search-index.json': '[]',
  '/fr/offline/': '<html lang="fr">loin',
  '/fr/cart/': '<html lang="fr">panier',
  '/fr/search-index.json': '[]',
  '/_astro/page.A1.js': 'import{a}from"./shared.S1.js";import("./later.L1.js")',
  '/_astro/Bag.B1.js': 'import"./shared.S1.js"',
  '/_astro/shared.S1.js': 'x',
  '/_astro/later.L1.js': 'big',
  '/_astro/all.C1.css': 'css',
  '/_astro/polo.H1_small.webp': 'aa',
  '/_astro/polo.H1_large.webp': 'aaaaaa',
  '/_astro/polo.H1_other.webp': 'aaa',
  '/zones.js': 'zones',
};

describe('the pages a device keeps', () => {
  it('keeps the bag and the page for no connection from the first visit, with what they start with', async () => {
    const b = browser(SITE);
    await b.send('install');
    const kept = [...b.held.get('shop-kept-1')!.keys()].map((u) => new URL(u).pathname);
    expect(kept.sort()).toEqual(['/_astro/Bag.B1.js', '/_astro/all.C1.css', '/_astro/page.A1.js', '/_astro/shared.S1.js', '/en/cart/', '/en/offline/', '/en/search-index.json']);
    b.net.up = false;
    expect(await (await b.visit('/en/cart/'))!.text()).toContain('bag');
    expect(await (await b.get('/_astro/shared.S1.js', 'script'))!.text()).toBe('x');
    expect(await (await b.get('/en/search-index.json', ''))!.text()).toBe('[]');
  });

  it('opens a page again without a connection, and says when it was kept', async () => {
    const b = browser(SITE);
    await b.send('install');
    expect(await (await b.visit('/en/products/polo/?color=black'))!.text()).not.toContain('data-kept');
    b.net.up = false;
    const again = await (await b.visit('/en/products/polo/'))!.text();
    expect(again).toMatch(/<html data-kept="\d{13}" lang="en">/);
    expect(again).toContain('polo');
  });

  it('keeps the first page opened, which came before the worker, with its photos', async () => {
    const b = browser(SITE);
    const photos = ['https://shop.test/_astro/polo.H1_small.webp', 'https://else.test/_astro/x.H1_y.webp', 'https://shop.test/share/polo.jpg'];
    await b.send('message', { data: { keep: 'en', photos }, source: { url: 'https://shop.test/en/products/polo/?from=whatsapp' } });
    await b.send('message', { data: { keep: 'en', photos }, source: { url: 'https://shop.test/en/admin/' } });
    expect([...b.held.get('shop-pages')!.keys()]).toEqual(['https://shop.test/en/products/polo/']);
    expect([...b.held.get('shop-photos')!.keys()]).toEqual([photos[0]]);
    b.net.up = false;
    expect(await (await b.visit('/en/products/polo/'))!.text()).toContain('polo');
  });

  it('says there is no connection for the others, in the language asked for', async () => {
    const b = browser(SITE);
    await b.send('install');
    await b.send('message', { data: { keep: 'fr' } });
    await b.send('message', { data: { keep: 'xx' } });
    b.net.up = false;
    expect(await (await b.visit('/en/products/tote/'))!.text()).toContain('away');
    expect(await (await b.visit('/fr/products/tote/'))!.text()).toContain('loin');
  });

  it('shows the copy when the connection is too slow, and keeps the late answer', async () => {
    const site: Record<string, string> = { ...SITE };
    const b = browser(site);
    await b.visit('/en/');
    site['/en/'] = '<html lang="en">new home';
    b.net.slow = true;
    expect(await (await b.visit('/en/'))!.text()).toContain('data-kept');
    b.net.slow = false;
    b.net.up = false;
    expect(await (await b.visit('/en/'))!.text()).toContain('new home');
  });

  it('never keeps the pages of staff, nor touches anything but reading this site', async () => {
    const b = browser(SITE);
    await b.visit('/en/admin/');
    expect(b.held.get('shop-pages')).toBeUndefined();
    expect(await b.send('fetch', { request: { method: 'POST', url: 'https://shop.test/en/', mode: 'cors', destination: '' } })).toBeUndefined();
    expect(await b.send('fetch', { request: { method: 'GET', url: 'https://api.test/orders', mode: 'cors', destination: '' } })).toBeUndefined();
    expect(await b.get('/settings-version.json', '')).toBeUndefined();
  });

  it('keeps the courier\'s page, which holds nothing of a parcel, for the road', async () => {
    const b = browser({ ...SITE, '/en/courier/': 'a parcel' });
    await b.visit('/en/courier/');
    b.net.up = false;
    expect(await (await b.visit('/en/courier/'))!.text()).toContain('a parcel');
  });

  it('gives a page that does not exist as it is', async () => {
    const b = browser(SITE);
    expect((await b.visit('/en/nowhere/'))!.status).toBe(404);
    expect([...(b.held.get('shop-pages')?.keys() ?? [])]).toEqual([]);
  });

  it('fetches a photo once, and shows another size of it without a connection', async () => {
    const b = browser(SITE);
    for (const path of ['/_astro/polo.H1_small.webp', '/_astro/polo.H1_large.webp', '/_astro/polo.H1_small.webp']) await b.get(path);
    expect(b.net.asked).toEqual(['/_astro/polo.H1_small.webp', '/_astro/polo.H1_large.webp']);
    b.net.up = false;
    expect(await (await b.get('/_astro/polo.H1_other.webp'))!.text()).toBe('aaaaaa');
    expect((await b.get('/_astro/tote.H2_a.webp'))!.type).toBe('error');
  });

  it('lets the oldest go first, not what was just opened', async () => {
    const b = browser({ ...SITE, '/en/a/': 'a', '/en/b/': 'b', '/en/c/': 'c' }, { keep: { pages: 2, photos: 2, files: 2 } });
    for (const path of ['/en/a/', '/en/b/', '/en/a/', '/en/c/']) await b.visit(path);
    expect([...b.held.get('shop-pages')!.keys()].map((u) => new URL(u).pathname)).toEqual(['/en/a/', '/en/c/']);
  });

  it('makes photos light when asked, keeping what they claimed', async () => {
    const b = browser(SITE);
    await (await b.caches.open('shop-said')).put('/saver', new Response('160px'));
    const html = await (await b.visit('/en/'))!.text();
    expect(html).toContain('<img class="x" sizes="160px" data-sizes="(min-width: 64rem) 50vw, 100vw" src=');
    expect(html).toContain('<img sizes="80px">');
    await (await b.caches.open('shop-said')).put('/saver', new Response('"><script>'));
    expect(await (await b.visit('/en/'))!.text()).toBe(SITE['/en/']);
  });

  it('takes the pages of a new build, in the languages used, and drops those of the last', async () => {
    const first = browser(SITE);
    await first.send('install');
    await first.send('message', { data: { keep: 'fr' } });
    const next = browser(SITE, {}, first.held, '2');
    await next.send('install');
    await next.send('activate');
    expect([...next.held.keys()].filter((k) => k.startsWith('shop-kept'))).toEqual(['shop-kept-2']);
    expect([...next.held.get('shop-kept-2')!.keys()].some((u) => u.endsWith('/fr/offline/'))).toBe(true);
  });

  it('can be taken back from every browser', async () => {
    const first = browser(SITE);
    await first.send('install');
    await first.visit('/en/');
    const off = browser(SITE, { worker: false }, first.held, '2');
    await off.send('install');
    await off.send('activate');
    expect([...off.held.keys()]).toEqual([]);
    expect(off.registration.unregister).toHaveBeenCalled();
  });
});
