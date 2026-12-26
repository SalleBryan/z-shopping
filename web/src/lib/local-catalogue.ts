// What staff changed about the products in the local stand-in, for `astro dev`.
// It follows infra/functions/catalogue.py and pieces.py. The shop's own pages
// ask it as they ask the API, so a change shows there as after a real one; what
// is published goes to the dev server (products.mjs), which builds its pages with it.
import invented from '@shop/persona.json';
import productsFile from '@shop/products.json?raw';
import { AccountError } from '@/lib/account';
import { wanted } from '@/lib/local-alerts';
import { DEFAULT_LOCALE, pick } from '@/lib/i18n';
import type { Measures } from '@/lib/measures';
import { changedIn, limits, missing, pieceOf, tidy, type Editing, type Opened, type Photo, type Piece, type PieceAction } from '@/lib/piece-draft';
import { rules, type ProductAction, type ShopProduct } from '@/lib/products';
import { same } from '@/lib/same';
import { rules as summaryRules, type Cost } from '@/lib/summary';
import type { Offer } from '@/stores/offers';

export const CATALOGUE_KEY = 'shop:local-catalogue';
export const PIECES_KEY = 'shop:local-pieces';
type Row = ShopProduct & { costs?: Cost[] };
type Changed = Record<string, Row>;
export interface PieceStore {
  drafts: Record<string, NonNullable<Editing['draft']>>;
  live: Record<string, { content: Piece; edition: number }>;
  /** Each product as it was in its earlier editions. */
  past: Record<string, (Piece | null)[]>;
}
const load = (): Changed => JSON.parse(localStorage.getItem(CATALOGUE_KEY) ?? '{}') as Changed;
const loadPieces = (): PieceStore => ({ drafts: {}, live: {}, past: {}, ...(JSON.parse(localStorage.getItem(PIECES_KEY) ?? '{}') as Partial<PieceStore>) });
/** What each product cost the shop, and since when. */
export const costs = () => Object.fromEntries(Object.values(load()).flatMap((p) => (p.costs ? [[p.id, p.costs]] : [])));
const keep = (p: Row) => localStorage.setItem(CATALOGUE_KEY, JSON.stringify({ ...load(), [p.id]: p }));

/** The shop's file, as it is written, with the invented measurements the dev server shows (products.mjs). */
const measured: Record<string, Measures> = (import.meta.env.DEV && (invented as { measures?: Record<string, Measures> }).measures) || {};
const files = new Map((JSON.parse(productsFile) as ({ id: string; price: number } & Parameters<typeof pieceOf>[0])[]).map((p) => [p.id, { price: p.price, content: pieceOf({ measures: measured[p.id], ...p }) }]));
const contentOf = (id: string, s = loadPieces()) => s.live[id]?.content ?? files.get(id)?.content;
const every = (s = loadPieces()) => [...new Set([...files.keys(), ...Object.keys(s.live)])];
const see = (images: Photo[]) => Object.fromEntries(images.flatMap((i) => (i.photo ? [[i.photo, `/__dev/photo/${i.photo}`]] : [])));

/** The colours and sizes of a product of the shop. */
export function shape(id: string): Pick<Piece, 'colors' | 'sizes'> {
  const content = contentOf(id);
  if (!content) throw new AccountError('stock.error.rejected');
  return { colors: content.colors, sizes: content.sizes };
}
/** What orders are priced from. */
export function catalogue() {
  const s = loadPieces();
  return every(s).map((id) => {
    const p = contentOf(id, s)!;
    return { id, name: pick(p.name, DEFAULT_LOCALE), price: rowOf(id).price, sizes: p.sizes, colors: p.colors.map((c) => c.id) };
  });
}
/** What the API says about products with their stock; only those someone changed, the pages have the others right. */
export function offers(ids: string[]): Record<string, Offer> {
  const changed = load();
  return Object.fromEntries(ids.flatMap((id) => (changed[id] ? [[id, { price: changed[id].price, ...(changed[id].hidden ? { hidden: true } : {}) }]] : [])));
}

/** Its price and its place in the shop. */
const rowOf = (id: string): Row => load()[id] ?? { id, price: files.get(id)!.price, changes: [] };

function shown(id: string, s = loadPieces()): ShopProduct {
  const draft = s.drafts[id];
  const live = s.live[id];
  const note = draft && { at: draft.at, by: draft.by };
  const card = ({ name, brand, category, subcategory, images }: Piece) => ({ name, brand, category, subcategory, ...(images[0] ? { image: images[0] } : {}) });
  if (!contentOf(id, s)) return { id, price: draft?.price ?? 0, changes: [], card: card(draft!.content), draft: { ...note!, new: true } };
  const asked = wanted()[id]?.price;
  const { costs: paid, ...row } = rowOf(id);
  return { ...row, ...(paid?.length ? { cost: paid.at(-1)!.cents / 100 } : {}), ...(asked ? { asked } : {}), ...(live ? { edition: live.edition, card: card(live.content) } : {}), ...(note ? { draft: note } : {}) };
}
export function products(): { products: ShopProduct[]; photos: Record<string, string> } {
  const s = loadPieces();
  const fresh = Object.keys(s.drafts).filter((id) => !contentOf(id, s));
  const all = [...every(s), ...fresh].map((id) => shown(id, s));
  return { products: all, photos: see(all.flatMap((p) => p.card?.image ?? [])) };
}
export function open(id: string, s = loadPieces()): Opened {
  const live = contentOf(id, s);
  const draft = s.drafts[id];
  if (!live && !draft) throw new AccountError('products.error.gone');
  return { product: shown(id, s), piece: { id, ...(live ? { live } : {}), ...(draft ? { draft } : {}), photos: see([...(live?.images ?? []), ...(draft?.content.images ?? [])]) } };
}

export function change(action: ProductAction, by: string): ShopProduct {
  const s = loadPieces();
  if (!contentOf(action.id, s)) throw new AccountError('products.error.rejected');
  const p = { ...rowOf(action.id) };
  let line: Pick<ShopProduct['changes'][number], 'what' | 'was' | 'now'>;
  if (action.do === 'price') {
    const { price, was } = action;
    if (!Number.isInteger(price) || price < 1 || price > rules.maxPrice) throw new AccountError('products.error.rejected');
    if (was !== p.price) throw new AccountError('products.error.changed');
    if (price === was && p.priced) return shown(p.id, s);
    line = price === was ? { what: 'confirm', now: price } : { what: 'price', was, now: price };
    Object.assign(p, { price, priced: true });
  } else if (action.do === 'cost') {
    const { cost, was } = action;
    if (!Number.isInteger(cost) || cost < 1 || cost > rules.maxPrice) throw new AccountError('products.error.rejected');
    const last = p.costs?.at(-1);
    if (was !== (last && last.cents / 100)) throw new AccountError('products.error.changed');
    if (cost === was) return shown(p.id, s);
    line = { what: 'cost', ...(was ? { was } : {}), now: cost };
    const slip = last && Date.parse(last.from) > Date.now() - summaryRules.costFixHours * 3_600_000;
    p.costs = [...(slip ? p.costs!.slice(0, -1) : (p.costs ?? [])), { from: slip ? last.from : new Date().toISOString(), cents: cost * 100 }].slice(-summaryRules.costsKept);
  } else {
    if (!!p.hidden === (action.do === 'hide')) return shown(p.id, s);
    line = { what: action.do };
    if (action.do === 'hide') p.hidden = true;
    else delete p.hidden;
  }
  p.changes = [{ at: new Date().toISOString(), by, ...line }, ...p.changes].slice(0, rules.historySize);
  keep(p);
  return shown(p.id, s);
}

/** Has the dev server build its pages with what is published. */
export function showEdited() {
  const s = loadPieces();
  const all = Object.entries(s.live).map(([id, { content, edition }]) => {
    const { tag, ...rest } = content;
    return { ...rest, ...(tag ? { tag } : {}), id, edition, price: rowOf(id).price };
  });
  return fetch('/__dev/catalogue', { method: 'POST', body: JSON.stringify(all) });
}

const known = (...all: (Piece | undefined)[]) => new Set(all.flatMap((p) => p?.images ?? []).flatMap((i) => i.src ?? []));
export async function edit(action: PieceAction, by: string): Promise<Partial<Opened>> {
  const s = loadPieces();
  const at = new Date().toISOString();
  let id = action.id ?? `new-${crypto.randomUUID().slice(0, 8)}`;
  const live = contentOf(id, s);
  const draft = s.drafts[id];
  const save = (content: Piece, price?: number) => {
    if (live && same(content, live)) delete s.drafts[id];
    else s.drafts[id] = { content, ...(price ? { price } : {}), rev: crypto.randomUUID(), at, by };
  };
  if (action.do === 'draft') {
    if (action.id && !live && !draft) throw new AccountError('products.error.changed');
    if (draft?.rev !== action.rev) throw new AccountError('products.error.changed');
    const content = tidy(action.content);
    const mine = known(live, draft?.content);
    const long = (w: Record<string, string>, most: number) => Object.values(w).some((x) => x.length > most);
    if (long(content.name, limits.name) || long(content.description, limits.description) || content.images.some((i) => i.src && !mine.has(i.src))) throw new AccountError('products.error.rejected');
    save(content, live ? undefined : action.price);
  } else if (action.do === 'discard') delete s.drafts[id];
  else if (action.do === 'restore') {
    const old = s.past[id]?.[action.edition];
    if (!old) throw new AccountError('products.error.rejected');
    save(old);
  } else {
    if (!draft || draft.rev !== action.rev) throw new AccountError('products.error.changed');
    if (missing(draft.content, draft.price, !live).length) throw new AccountError('products.error.rejected');
    delete s.drafts[id];
    if (live) {
      const edition = (s.live[id]?.edition ?? 0) + 1;
      (s.past[id] ??= [])[edition - 1] = live;
      s.live[id] = { content: draft.content, edition };
      const p = rowOf(id);
      keep({ ...p, changes: [{ at, by, what: 'edit' as const, edition, fields: changedIn(live, draft.content) }, ...p.changes].slice(0, rules.historySize) });
    } else {
      const name = pick(draft.content.name, DEFAULT_LOCALE).normalize('NFKD').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/[\s_]+/g, '-').slice(0, 60) || 'product';
      id = contentOf(name, s) ? `${name}-${crypto.randomUUID().slice(0, 4)}` : name;
      s.live[id] = { content: draft.content, edition: 1 };
      keep({ id, price: draft.price!, priced: true, changes: [{ at, by, what: 'add', now: draft.price! }] });
    }
  }
  localStorage.setItem(PIECES_KEY, JSON.stringify(s));
  if (action.do === 'publish') await showEdited();
  return contentOf(id, s) || s.drafts[id] ? open(id, s) : {};
}

export async function photo(file: Blob): Promise<{ photo: string; url: string }> {
  const name = crypto.randomUUID().replaceAll('-', '');
  const url = `/__dev/photo/${name}`;
  if (!(await fetch(url, { method: 'POST', body: file })).ok) throw new AccountError('products.error.photo');
  return { photo: name, url };
}
