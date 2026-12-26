// The daily summary: what the shop sold on each day, what that left it, and
// the cash couriers still have. The API works the days out
// (infra/functions/summary_rules.py) by the limits in src/data/summary.json;
// summary.cases.json holds the examples both are tested with. What a day is
// compared with, and when its profit can be told, is decided here.
import rulesJson from '@/data/summary.json';
import { countries as offsets } from '@/data/utc-offsets.json';
import type { Order } from '@/lib/account';
import type { Localized } from '@/lib/i18n';
import { hasFeature } from '@/lib/plan';
import { partOff } from '@/lib/promos';

export interface Cost {
  from: string;
  cents: number;
}
export interface Sold {
  id: string;
  /** As it was when it was ordered. */
  name: Localized;
  sales: number;
}
/** Amounts are in cents of the shop's currency. */
export interface SummaryDay {
  day: string;
  orders: number;
  /** Confirmed or paid, and cancelled since. They are in nothing else here. */
  cancelled: number;
  pieces: number;
  sales: number;
  /** The part of the sales whose cost is known, and that cost. */
  costed: number;
  cost: number;
  best: (Sold & { pieces: number })[];
}
/** What was paid at the door for one order, and has not reached the shop. */
export interface CashDue {
  orderId: string;
  customer: string;
  /** In whole units, in the money it was paid in. */
  amount: string | number;
  currency: string;
  /** When it was collected. */
  since: string;
  who?: string;
  /** A company that delivers, not the shop's own courier. */
  carrier: boolean;
}
export interface ShopSummary {
  /** The day it is where the shop is. */
  today: string;
  /** From the first one with an order, oldest first. */
  days: SummaryDay[];
  /** Sold, and nobody said what they cost; what brought the most first. */
  uncosted: Sold[];
  /** Pieces sold in as many days as the page reads, by product. */
  sold: Record<string, number>;
  cash: CashDue[];
}

export const rules = rulesJson;
export const summaryOn = hasFeature('summary');

export const dayAt = (at: string | number, country: string) => new Date(new Date(at).getTime() + ((offsets as Record<string, number>)[country] ?? 0) * 3_600_000).toISOString().slice(0, 10);
export const daysAfter = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** What a piece cost when it was ordered: the last cost set by then, or the first one ever for orders before it. */
export function costAt(costs: Cost[], at: string): number | undefined {
  const known = [...costs].sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  return (known.filter((c) => Date.parse(c.from) <= Date.parse(at)).at(-1) ?? known[0])?.cents;
}

/** Those that belong together, by a name for each. */
function grouped<T>(all: T[], by: (x: T) => string): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const x of all) found.set(by(x), [...(found.get(by(x)) ?? []), x]);
  return found;
}
type Placed = Pick<Order, 'createdAt' | 'status' | 'history' | 'items' | 'returns'>;
const firm = (order: Placed) => !!order.history?.some((h) => h.status === 'PAID' || h.status === 'CONFIRMED');
/** The pieces of an order that did not come back for their money, and what they brought after discounts. */
function keptLines(order: Placed) {
  const gone = new Map<string, number>();
  const key = (i: { productId: string; color: string; size: string }) => [i.productId, i.color, i.size].join('|');
  for (const i of (order.returns ?? []).filter((r) => r.status === 'REFUNDED').flatMap((r) => r.items)) gone.set(key(i), (gone.get(key(i)) ?? 0) + i.quantity);
  return order.items.flatMap((line) => {
    const back = Math.min(line.quantity, gone.get(key(line)) ?? 0);
    gone.set(key(line), (gone.get(key(line)) ?? 0) - back);
    const pieces = line.quantity - back;
    const off = line.offCents ?? 0;
    return pieces ? [{ id: line.productId, name: line.name, pieces, sales: line.unitPriceCents * pieces - (off - partOff(off, line.quantity, 0, back)) }] : [];
  });
}

function dayOf(day: string, orders: Placed[], costs: Record<string, Cost[]>): SummaryDay {
  const sum = { orders: 0, cancelled: 0, pieces: 0, sales: 0, costed: 0, cost: 0 };
  const products = new Map<string, Sold & { pieces: number }>();
  for (const order of orders) {
    if (order.status === 'CANCELLED') {
      sum.cancelled++;
      continue;
    }
    sum.orders++;
    for (const { id, name, pieces, sales } of keptLines(order)) {
      sum.pieces += pieces;
      sum.sales += sales;
      const cost = costAt(costs[id] ?? [], order.createdAt);
      if (cost !== undefined) (sum.costed += sales), (sum.cost += cost * pieces);
      const found = products.get(id) ?? { id, name, pieces: 0, sales: 0 };
      products.set(id, { ...found, pieces: found.pieces + pieces, sales: found.sales + sales });
    }
  }
  const best = [...products.values()].sort((a, b) => b.pieces - a.pieces || b.sales - a.sales || a.id.localeCompare(b.id)).slice(0, rules.best);
  return { day, ...sum, best };
}
/** Each day from the first one with an order until today, as far back as the page looks. */
export function daysOf(orders: Placed[], costs: Record<string, Cost[]>, today: string, country: string): SummaryDay[] {
  const first = daysAfter(today, 1 - rules.days);
  const byDay = grouped(orders.filter(firm), (o) => dayAt(o.createdAt, country));
  const start = [...byDay.keys()].filter((d) => d >= first && d <= today).sort()[0];
  const all: SummaryDay[] = [];
  for (let day = start; day && day <= today; day = daysAfter(day, 1)) all.push(dayOf(day, byDay.get(day) ?? [], costs));
  return all;
}
/** How many pieces of each product were sold, to know what to order again first. */
export function soldIn(orders: Placed[]): Record<string, number> {
  const found: Record<string, number> = {};
  for (const { id, pieces } of orders.filter((o) => firm(o) && o.status !== 'CANCELLED').flatMap(keptLines)) found[id] = (found[id] ?? 0) + pieces;
  return found;
}
export function uncostedIn(orders: Placed[], costs: Record<string, Cost[]>): Sold[] {
  const found = new Map<string, Sold>();
  for (const { id, name, sales } of orders.filter((o) => firm(o) && o.status !== 'CANCELLED').flatMap(keptLines))
    if (!costs[id]?.length) found.set(id, { id, name, sales: (found.get(id)?.sales ?? 0) + sales });
  return [...found.values()].sort((a, b) => b.sales - a.sales || a.id.localeCompare(b.id)).slice(0, rules.uncosted);
}

/** The middle one of the finished days before a day, and how that day compares; nothing while there are too few to say. */
export function usualFor(days: SummaryDay[], day: string, today: string): { sales: number; than?: 'more' | 'less' | 'same' } | undefined {
  const { over, from, sold, by } = rules.usual;
  const before = days.filter((d) => d.day < day && d.day < today).slice(-over);
  if (before.length < from || before.filter((d) => d.sales > 0).length < sold) return undefined;
  const sorted = before.map((d) => d.sales).sort((a, b) => a - b);
  const half = sorted.length / 2;
  const sales = Math.round((sorted[Math.ceil(half) - 1]! + sorted[Math.floor(half)]!) / 2);
  const here = days.find((d) => d.day === day);
  // Today is not over, so it is not held against whole days.
  if (!here || day >= today || !sales) return { sales };
  return { sales, than: here.sales >= sales * (1 + by) ? 'more' : here.sales <= sales * (1 - by) ? 'less' : 'same' };
}

/** What sales left after what the pieces cost, and the part of them that is known for; `profit` only once that is enough of them. */
export function profitOf(...days: Pick<SummaryDay, 'sales' | 'costed' | 'cost'>[]): { known: number; profit?: number } {
  const [sales, costed, cost] = (['sales', 'costed', 'cost'] as const).map((k) => days.reduce((n, d) => n + d[k], 0)) as [number, number, number];
  const known = sales ? costed / sales : 0;
  return known >= rules.costKnown ? { known, profit: costed - cost } : { known };
}

export interface Holder {
  key: string;
  who?: string;
  carrier: boolean;
  currency: string;
  amount: number;
  /** Oldest first. */
  orders: CashDue[];
  /** Whole days since the oldest was collected, when that is longer than it should take. */
  late?: number;
}
/** The same cash by who has it: those who have had some for too long first, then the largest sums. */
export function holders(cash: CashDue[], now = Date.now()): Holder[] {
  const all = grouped(cash, (c) => JSON.stringify([c.who?.toLocaleLowerCase() ?? '', c.carrier, c.currency]));
  return [...all]
    .map(([key, found]): Holder => {
      const orders = [...found].sort((a, b) => a.since.localeCompare(b.since));
      const { who, carrier, currency, since } = orders[0]!;
      const days = Math.floor((now - Date.parse(since)) / 86_400_000);
      return { key, ...(who ? { who } : {}), carrier, currency, amount: orders.reduce((n, o) => n + Number(o.amount), 0), orders, ...(days >= rules.cashOld ? { late: days } : {}) };
    })
    .sort((a, b) => (b.late ?? 0) - (a.late ?? 0) || b.amount - a.amount || a.key.localeCompare(b.key));
}
