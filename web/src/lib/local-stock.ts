// The shop's stock as its staff change it, in the local stand-in for
// `astro dev`. It follows infra/functions/stockroom.py, on top of the opening
// stock and the orders that src/lib/local-backend.ts keeps.
import { AccountError } from '@/lib/account';
import { variantKey, type Availability } from '@/lib/inventory';
import { COUNTS_KEY, counts, levels, localOrders, taken } from '@/lib/local-backend';
import { products, shape } from '@/lib/local-catalogue';
import { returnStep } from '@/lib/returns';
import { after, historySize, most, type ShopStock, type StockAction } from '@/lib/stockroom';

/** Orders whose pieces are sold and still on the shelf. */
const ON_SHELF = ['PENDING_PAYMENT', 'PAID', 'CONFIRMED'];

function waiting() {
  const found: Record<string, Availability> = {};
  const add = (id: string, color: string, size: string, n: number) => {
    const of = (found[id] ??= {});
    of[variantKey(color, size)] = (of[variantKey(color, size)] ?? 0) + n;
  };
  for (const order of localOrders()) {
    if (ON_SHELF.includes(order.status)) for (const i of order.items) add(i.productId, i.color, i.size, i.quantity);
    for (const ret of order.returns ?? []) if (returnStep(ret.status)?.next.length) for (const i of ret.items) if (i.to) add(i.productId, i.to.color, i.to.size, i.quantity);
  }
  return found;
}

export async function stock(): Promise<{ stock: ShopStock[]; photos: Record<string, string> }> {
  const all = await levels();
  const [sold, kept, { products: list, photos }] = [waiting(), counts(), products()];
  return {
    stock: list
      .filter((p) => !p.draft?.new)
      .map((p) => ({
        id: p.id,
        left: all[p.id] ?? {},
        waiting: sold[p.id] ?? {},
        ...(kept[p.id]?.rev ? { rev: kept[p.id]!.rev } : {}),
        ...(p.hidden ? { hidden: true } : {}),
        ...(p.edition ? { edition: p.edition, card: p.card, ...shape(p.id) } : {}),
        changes: kept[p.id]?.changes ?? [],
      })),
    photos,
  };
}

export async function changeStock(action: StockAction, by: string): Promise<ShopStock> {
  const { colors, sizes } = shape(action.id);
  const kept = counts();
  const was = kept[action.id];
  if (was?.rev !== action.rev) throw new AccountError('stock.error.changed');
  const left = (await levels())[action.id] ?? {};
  const has = new Set(colors.flatMap((c) => sizes.map((s) => variantKey(c.id, s))));
  const pieces = action.do === 'stop' ? {} : action.pieces;
  if (Object.entries(pieces).some(([v, n]) => !has.has(v) || !Number.isInteger(n) || Math.abs(n) > most) || (action.do !== 'stop' && !Object.keys(pieces).length)) throw new AccountError('stock.error.rejected');
  const now = action.do === 'stop' ? {} : { ...left, ...Object.fromEntries(Object.entries(pieces).map(([v, n]) => [v, after(left[v], n)])) };
  const lines = Object.keys(pieces).flatMap((v) => (now[v] === left[v] ? [] : [{ variant: v, ...(left[v] === undefined ? {} : { was: left[v] }), now: now[v]! }]));
  if (lines.length || (action.do === 'stop' && Object.keys(left).length)) {
    const gone = taken()[action.id] ?? {};
    kept[action.id] = {
      // What orders took is taken off again each time it is read.
      base: Object.fromEntries(Object.entries(now).map(([v, n]) => [v, n! + (gone[v] ?? 0)])),
      rev: crypto.randomUUID(),
      changes: [{ at: new Date().toISOString(), by, what: action.do, ...(lines.length ? { pieces: lines } : {}) }, ...(was?.changes ?? [])].slice(0, historySize),
    };
    localStorage.setItem(COUNTS_KEY, JSON.stringify(kept));
  }
  return (await stock()).stock.find((p) => p.id === action.id)!;
}
