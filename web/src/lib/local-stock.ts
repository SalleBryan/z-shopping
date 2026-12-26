// The shop's stock as its staff change it, in the local stand-in for
// `astro dev`. It follows infra/functions/stockroom.py, on top of the opening
// stock and the orders that src/lib/local-backend.ts keeps.
import { AccountError } from '@/lib/account';
import { wanted } from '@/lib/local-alerts';
import { variantKey, type Availability } from '@/lib/inventory';
import { baseOf, COUNTS_KEY, counts, localOrders, rows, type LocalOrder } from '@/lib/local-backend';
import { products, shape } from '@/lib/local-catalogue';
import { loadPlaces, placeList, savePlaces } from '@/lib/local-places';
import { kept, MAIN, partsOf, placeOf, type HeldLine, type PlaceDraft, type Places } from '@/lib/places';
import { returnStep } from '@/lib/returns';
import { after, historySize, most, piecesIn, type ShopStock, type StockAction, type StockChange, type Transfer } from '@/lib/stockroom';

/** Orders whose pieces are sold and still on the shelf. */
const ON_SHELF = ['PENDING_PAYMENT', 'PAID', 'CONFIRMED'];
type Who = { name: string; place?: string };

/** By place, then by product. */
function waiting() {
  const found: Record<string, Record<string, Availability>> = {};
  const add = (h: HeldLine) => {
    const of = ((found[placeOf(h)] ??= {})[h.productId] ??= {});
    const v = variantKey(h.color, h.size);
    of[v] = (of[v] ?? 0) + h.quantity;
  };
  for (const order of localOrders() as LocalOrder[]) {
    // What is packed, or on its way to where it will be, is on no shelf.
    if (ON_SHELF.includes(order.status)) for (const part of partsOf(order)) for (const h of part.lines) if (!h.from && !h.packed) add({ ...h, place: part.place });
    for (const ret of order.returns ?? [])
      if (returnStep(ret.status)?.next.length) for (const h of ret.held ?? ret.items.flatMap((i) => (i.to ? [{ productId: i.productId, quantity: i.quantity, ...i.to }] : []))) add(h);
  }
  return found;
}

export async function stock(): Promise<{ stock: ShopStock[]; places: Places; photos: Record<string, string> }> {
  const all = await rows();
  const [sold, saved, { products: list, photos }, places, asked] = [waiting(), counts(), products(), loadPlaces(), wanted()];
  return {
    places,
    stock: list
      .filter((p) => !p.draft?.new)
      .map((p) => {
        const { rev, moves, changes = [] } = saved[p.id] ?? {};
        const shelf = (place: string) => ({ left: kept(all[p.id], place), waiting: sold[place]?.[p.id] ?? {} });
        return {
          id: p.id,
          ...shelf(MAIN),
          ...(places.list.length > 1 ? { at: Object.fromEntries(places.list.filter((x) => x.id !== MAIN).map((x) => [x.id, shelf(x.id)])) } : {}),
          ...(moves?.length ? { moves } : {}),
          ...(rev ? { rev } : {}),
          ...(asked[p.id]?.back ? { asked: asked[p.id]!.back } : {}),
          ...(p.hidden ? { hidden: true } : {}),
          ...(p.edition ? { edition: p.edition, card: p.card, ...shape(p.id) } : {}),
          changes,
        };
      }),
    photos,
  };
}

export async function changeStock(action: StockAction, who: Who): Promise<ShopStock> {
  const { colors, sizes } = shape(action.id);
  const saved = counts();
  const was = saved[action.id];
  const places = placeList();
  if (was?.rev !== action.rev) throw new AccountError('stock.error.changed');
  const row = (await rows())[action.id];
  const has = new Set(colors.flatMap((c) => sizes.map((s) => variantKey(c.id, s))));
  let at: Record<string, Availability> = Object.fromEntries([MAIN, ...Object.keys(row?.at ?? {})].map((p) => [p, { ...kept(row, p) }]));
  let moves = was?.moves ?? [];

  const worksIn = (place?: string) => {
    if (who.place && who.place !== place) throw new AccountError('admin.error.place');
  };
  const known = (place: string) => {
    if (!places.some((p) => p.id === place)) throw new AccountError('stock.error.rejected');
    return place;
  };
  const numbers = (given: Record<string, number>, least: number) => {
    if (!Object.keys(given).length || Object.entries(given).some(([v, n]) => !has.has(v) || !Number.isInteger(n) || n < least || n > most)) throw new AccountError('stock.error.rejected');
    return given;
  };
  const put = (place: string, by: Record<string, number>) => {
    const left = (at[place] ??= {});
    return Object.entries(by).flatMap(([v, n]) => {
      const before = left[v];
      left[v] = after(before, n);
      return left[v] === before ? [] : [{ variant: v, ...(before === undefined ? {} : { was: before }), now: left[v]! }];
    });
  };

  let line: Partial<StockChange> = {};
  if (action.do === 'stop') {
    worksIn();
    const counted = Object.values(at).some((x) => Object.keys(x).length) || moves.length;
    at = Object.fromEntries(Object.keys(at).map((p) => [p, {}]));
    moves = [];
    if (counted) line = { pieces: undefined, what: 'stop' };
  } else if (action.do === 'arrived' || action.do === 'counted') {
    const place = known(action.place ?? who.place ?? MAIN);
    worksIn(place);
    const pieces = put(place, numbers(action.pieces, -most));
    if (pieces.length) line = { ...(place === MAIN ? {} : { place }), pieces };
  } else if (action.do === 'move') {
    const [from, to] = [known(action.from), known(action.to)];
    worksIn(from);
    if (from === to) throw new AccountError('stock.error.rejected');
    const sent = numbers(action.pieces, 1);
    if (Object.entries(sent).some(([v, n]) => (at[from]?.[v] ?? 0) < n)) throw new AccountError('stock.error.changed');
    const move: Transfer = { id: crypto.randomUUID().slice(0, 8), from, to, at: new Date().toISOString(), by: who.name, pieces: sent };
    line = { from, to, pieces: put(from, Object.fromEntries(Object.entries(sent).map(([v, n]) => [v, -n]))) };
    moves = [move, ...moves];
  } else if (action.do === 'here' || action.do === 'undo') {
    const move = moves.find((m) => m.id === action.move);
    if (!move) throw new AccountError('stock.error.changed');
    const place = action.do === 'here' ? move.to : move.from;
    worksIn(place);
    const came = { ...move.pieces, ...(action.do === 'here' ? action.pieces : {}) };
    if (Object.entries(came).some(([v, n]) => n < 0 || n > (move.pieces[v] ?? -1))) throw new AccountError('stock.error.rejected');
    const missing = Object.fromEntries(Object.entries(move.pieces).flatMap(([v, n]) => (came[v]! < n ? [[v, n - came[v]!]] : [])));
    moves = moves.filter((m) => m !== move);
    line = { from: move.from, to: move.to, pieces: put(place, came), ...(Object.keys(missing).length ? { missing } : {}) };
  }

  if (Object.keys(line).length) {
    const { [MAIN]: left = {}, ...others } = at;
    saved[action.id] = {
      // What orders took is taken off again each time it is read.
      ...baseOf(action.id, { left, at: others }),
      ...(moves.length ? { moves } : {}),
      rev: crypto.randomUUID(),
      changes: [{ at: new Date().toISOString(), by: who.name, what: action.do, ...line }, ...(was?.changes ?? [])].slice(0, historySize),
    };
    localStorage.setItem(COUNTS_KEY, JSON.stringify(saved));
  }
  return (await stock()).stock.find((p) => p.id === action.id)!;
}

export const changePlaces = (list: PlaceDraft[], rev: string | undefined, by: string) =>
  savePlaces(list, rev, by, async (id) => {
    const all = await rows();
    const moving = Object.values(counts()).some((c) => c.moves?.some((m) => m.from === id || m.to === id));
    return !moving && !Object.keys(waiting()[id] ?? {}).length && Object.values(all).every((r) => !piecesIn(kept(r, id)));
  });
