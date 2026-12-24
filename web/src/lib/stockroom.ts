// What the shop's staff do with its stock: add what arrived, or type what they
// count on the shelf. It is in force at once. The API decides and keeps it
// (infra/functions/stockroom.py); this has what the page says about it.
//
// On the shelf there is more than what is left to sell: the pieces of orders
// that are not packed yet are sold and still there. So a count is of both, and
// what is sent is by how many it differs, which stays right when an order
// comes in meanwhile.
import rulesJson from '@/data/catalogue.json';
import { variantKey, type Availability } from '@/lib/inventory';
import type { Card } from '@/lib/piece-draft';
import { shop } from '@/lib/shop';

export type Way = 'arrived' | 'counted';
export interface StockChange {
  at: string;
  by: string;
  /** "stop": it is no longer counted. */
  what: Way | 'stop';
  /** What is left to sell of each colour and size, before (nothing: it was not counted) and after. */
  pieces?: { variant: string; was?: number; now: number }[];
}
/** What is left of a product. A colour and size that is not in `left` is not counted, and always available. */
export interface ShopStock {
  id: string;
  left: Availability;
  /** Sold, and still on the shelf. */
  waiting: Availability;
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
export type StockAction = { do: Way; id: string; rev?: string; pieces: Record<string, number> } | { do: 'stop'; id: string; rev?: string };

export const most: number = rulesJson.stockMost;
export const historySize: number = rulesJson.historySize;
/** The same number that shoppers' "Only N left" starts from. */
export const lowFrom: number = shop.lowStockThreshold;

export type Level = 'open' | 'gone' | 'low' | 'fine';
export const levelOf = (left: number | undefined): Level => (left === undefined ? 'open' : left <= 0 ? 'gone' : left <= lowFrom ? 'low' : 'fine');

type Kept = Pick<ShopStock, 'left' | 'waiting' | 'hidden'> & { colors: { id: string }[]; sizes: string[] };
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
export const stockLists = ['all', 'low', 'gone', 'open'] as const;
export type StockList = (typeof stockLists)[number];
export function inStockList(p: Kept, list: StockList): boolean {
  if (list === 'all') return true;
  if (p.hidden) return false;
  const { at, level } = standOf(p);
  return list === 'open' ? at.open > 0 : level === list;
}
/** Those with the most colours and sizes sold out first, then the most that run low. */
export const byNeed = (a: Kept, b: Kept) => {
  const [x, y] = [standOf(a).at, standOf(b).at];
  return y.gone - x.gone || y.low - x.low;
};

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
