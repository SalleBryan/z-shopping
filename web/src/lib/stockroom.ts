// What the shop's staff do with its stock: add what arrived, or type what they
// count on the shelf. It is in force at once. The API decides and keeps it
// (infra/functions/stockroom.py); this has what the page says about it.
//
// On the shelf there is more than what is left to sell: the pieces of orders
// that are not packed yet are sold and still there. So a count is of both, and
// what is sent is by how many it differs, which stays right when an order
// comes in meanwhile.
import rulesJson from '@/data/catalogue.json';
import { peopleIn } from '@/lib/alerts';
import { variantKey, type Availability } from '@/lib/inventory';
import { factsOf, type Card, type Department, type Photo } from '@/lib/piece-draft';
import { MAIN, sellable, type Place } from '@/lib/places';
import { onItsWay, type ProductFacts } from '@/lib/products';
import { shop } from '@/lib/shop';

export type Way = 'arrived' | 'counted';
export interface StockChange {
  at: string;
  by: string;
  /** "stop": it is no longer counted. "move": sent to another place; "here": it came; "undo": it did not leave after all. */
  what: Way | 'stop' | 'move' | 'here' | 'undo';
  /** Where; nothing: in the shop itself. */
  place?: string;
  from?: string;
  to?: string;
  /** Sent, and never arrived. */
  missing?: Record<string, number>;
  /** What is left to sell of each colour and size, before (nothing: it was not counted) and after. */
  pieces?: { variant: string; was?: number; now: number }[];
}
/** Pieces between two places. Nobody can buy them until someone says they arrived. */
export interface Transfer {
  id: string;
  from: string;
  to: string;
  at: string;
  by: string;
  pieces: Record<string, number>;
}
/** What is left of a product. A colour and size that is not in `left` is not counted, and always available. */
export interface Shelf {
  left: Availability;
  waiting: Availability;
}
export interface ShopStock extends Shelf {
  id: string;
  left: Availability;
  /** Sold, and still on the shelf. */
  waiting: Availability;
  /** The same in each other place, when the shop has several; `left` and `waiting` are the shop itself then. */
  at?: Record<string, Shelf>;
  /** On its way between them. */
  moves?: Transfer[];
  /** How many people asked to be told when a colour and size is back. */
  asked?: Record<string, number>;
  /** New each time staff change it. */
  rev?: string;
  hidden?: boolean;
  /** Once its texts and photos were edited: what the list shows, and the colours and sizes it has now. */
  edition?: number;
  card?: Card;
  colors?: { id: string; label: Record<string, string>; hex: string }[];
  sizes?: string[];
  /** Newest first. */
  changes: StockChange[];
}
/** `rev` is that of the stock they were looking at: it is refused when someone of the team changed it since. */
export type StockAction = { id: string; rev?: string } & (
  | { do: Way; place?: string; pieces: Record<string, number> }
  | { do: 'move'; from: string; to: string; pieces: Record<string, number> }
  /** `pieces`: how many came, when some are missing. */
  | { do: 'here'; move: string; pieces?: Record<string, number> }
  | { do: 'undo'; move: string }
  | { do: 'stop' }
);

/** What one place has of a product. */
export const shelfOf = (p: Pick<ShopStock, 'left' | 'waiting' | 'at'>, place: string): Shelf => (place === MAIN ? p : p.at?.[place]) ?? { left: {}, waiting: {} };
/** The whole shop's: what customers can buy, and what is sold and still on any shelf. */
export function everywhere(p: Pick<ShopStock, 'left' | 'waiting' | 'at'>, places: Place[]): Shelf {
  if (places.length < 2) return p;
  const waiting: Availability = {};
  for (const { id } of places) for (const [v, n] of Object.entries(shelfOf(p, id).waiting)) waiting[v] = (waiting[v] ?? 0) + n!;
  const at = Object.fromEntries(Object.entries(p.at ?? {}).map(([id, s]) => [id, s.left]));
  return { left: sellable({ left: p.left, at }, places), waiting };
}
export const piecesIn = (n: Record<string, number | undefined>) => Object.values(n).reduce<number>((sum, x) => sum + (x ?? 0), 0);
/** Another place with the most of what is sold out or runs low here, and how much of it that is. */
export function refillFrom(p: Pick<ShopStock, 'left' | 'waiting' | 'at'>, place: string, places: Place[], variants: string[]): { place: string; pieces: Record<string, number> } | undefined {
  const here = shelfOf(p, place).left;
  const low = variants.filter((v) => here[v] !== undefined && here[v]! <= lowFrom);
  const all = places
    .filter((x) => x.id !== place)
    .map((x) => ({ place: x.id, pieces: Object.fromEntries(low.flatMap((v) => ((shelfOf(p, x.id).left[v] ?? 0) > 0 ? [[v, shelfOf(p, x.id).left[v]!]] : []))) }))
    .filter((x) => Object.keys(x.pieces).length);
  return all.sort((a, b) => piecesIn(b.pieces) - piecesIn(a.pieces))[0];
}

export const most: number = rulesJson.stockMost;
export const historySize: number = rulesJson.historySize;
/** The same number that shoppers' "Only N left" starts from. */
export const lowFrom: number = shop.lowStockThreshold;

export type Level = 'open' | 'gone' | 'low' | 'fine';
export const levelOf = (left: number | undefined): Level => (left === undefined ? 'open' : left <= 0 ? 'gone' : left <= lowFrom ? 'low' : 'fine');

type Kept = Pick<ShopStock, 'left' | 'waiting' | 'hidden' | 'moves' | 'asked'> & { colors: { id: string }[]; sizes: string[] };
export interface Shade {
  id: string;
  label: string;
  hex: string;
}
export type StockFacts = Omit<ProductFacts, 'placeholder'> & { colors: Shade[]; sizes: string[] };
export type StockItem = StockFacts & Omit<ShopStock, 'colors' | 'card'>;
/** What the shop has, by the API; what they look like, as the page was built, or as edited since. */
export function stockItems(rows: ShopStock[], facts: StockFacts[], { departments, brands, locale, l, see }: { departments: Department[]; brands: { id: string; label: string }[]; locale: string; l: (value: Card['name']) => string; see: (p: Photo) => string | undefined }): StockItem[] {
  const built = new Map(facts.map((f) => [f.id, f]));
  return rows.flatMap(({ card, colors, ...p }): StockItem[] => {
    const f = built.get(p.id);
    if (!card || !colors || !p.sizes || (f && !onItsWay({ ...f, ...p }))) return f ? [{ ...f, ...p, sizes: f.sizes }] : [];
    return [{ ...f, ...factsOf(p.id, card, locale, departments, brands, see), ...p, sizes: p.sizes, colors: colors.map((c) => ({ id: c.id, hex: c.hex, label: l(c.label) })) }];
  });
}

export const variantsOf = ({ colors, sizes }: Pick<Kept, 'colors' | 'sizes'>) => colors.flatMap((c) => sizes.map((s) => variantKey(c.id, s)));

/** How a product stands: how many of its colours and sizes are at each level, and its pieces. */
export function standOf(p: Kept) {
  const at: Record<Level, number> = { open: 0, gone: 0, low: 0, fine: 0 };
  let left = 0;
  let waiting = 0;
  const variants = variantsOf(p);
  for (const v of variants) {
    at[levelOf(p.left[v])]++;
    left += p.left[v] ?? 0;
    waiting += p.waiting[v] ?? 0;
  }
  // As a whole: what most needs looking at. Not counted only when nothing of it is.
  const level: Level = at.open === variants.length ? 'open' : at.gone === variants.length ? 'gone' : at.gone || at.low ? 'low' : 'fine';
  return { at, left, waiting, level };
}

/** The lists of the page, in order. The first has everything; the others leave out what is off sale, which nobody can order. */
export const stockLists = ['all', 'low', 'gone', 'open', 'asked', 'moving'] as const;
export type StockList = (typeof stockLists)[number];
export function inStockList(p: Kept, list: StockList): boolean {
  if (list === 'all') return true;
  if (list === 'moving') return !!p.moves?.length;
  if (p.hidden) return false;
  if (list === 'asked') return peopleIn(p.asked) > 0;
  const { at, level } = standOf(p);
  return list === 'open' ? at.open > 0 : level === list;
}
/** Those with the most colours and sizes sold out first, then the most that run low. */
export const byNeed = (a: Kept, b: Kept) => {
  const [x, y] = [standOf(a).at, standOf(b).at];
  return y.gone - x.gone || y.low - x.low;
};

/** Those most people wait for first. */
export const byDemand = (a: Kept, b: Kept) => peopleIn(b.asked) - peopleIn(a.asked);

/** How many lie on the shelf, sold or not; nothing when it is not counted. */
export const onShelf = (p: Pick<Kept, 'left' | 'waiting'>, variant: string) => (p.left[variant] === undefined ? undefined : p.left[variant] + (p.waiting[variant] ?? 0));

/** What to send for the numbers that were typed: by how much each changes. Those that change nothing are left out. */
export function piecesOf(way: Way, typed: Record<string, number>, p: Pick<Kept, 'left' | 'waiting'>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(typed).flatMap(([v, n]) => {
      if (way === 'arrived') return n > 0 ? [[v, n]] : [];
      const by = n - (onShelf(p, v) ?? p.waiting[v] ?? 0);
      // The first count of a size is news, whatever it is.
      return by !== 0 || p.left[v] === undefined ? [[v, by]] : [];
    }),
  );
}
/** What is left once they are saved. Never below nothing: what is missing was sold to someone already. */
export const after = (left: number | undefined, by: number) => Math.max(0, Math.min(most, (left ?? 0) + by));

/** By how many pieces a change moved the stock. */
export const netOf = (c: StockChange) => (c.pieces ?? []).reduce((n, p) => n + p.now - (p.was ?? 0), 0);

/** How many boxes stand for this many pieces, when the fullest shelf has `fullest`. */
export const BOXES = 6;
export const boxesFor = (pieces: number, fullest: number) => Math.ceil(pieces / Math.max(1, Math.ceil(fullest / BOXES)));
