// Where a shop's pieces are: the shop itself, and any warehouse beside it. The
// list is in the order the shop wants its orders sent from; customers can buy
// what is in the places that send, and an order leaves from one place when one
// has all of it. The API decides (infra/functions/places.py, tested with the
// same places.cases.json); this has what the pages and the local stand-in need.
import rulesJson from '@/data/catalogue.json';
import type { Availability } from '@/lib/inventory';

/** The shop itself. It is always there; its name can be left out. */
export const MAIN = 'main';
export type PlaceKind = 'shop' | 'warehouse';
export interface Place {
  id: string;
  name: string;
  kind: PlaceKind;
  /** Whether orders leave from it. The others only fill it up again. */
  sends: boolean;
}
/** The list with what is needed to change it; `rev` is refused when someone changed it since. */
export interface Places {
  list: Place[];
  rev?: string;
  changed?: { at: string; by: string; added?: string[]; closed?: string[] };
}
/** One that is new has no id yet. */
export type PlaceDraft = Omit<Place, 'id'> & { id?: string };

export const ONE_PLACE: Place[] = [{ id: MAIN, name: '', kind: 'shop', sends: true }];
export const placesMost: number = rulesJson.placesMost;
export const placeName: number = rulesJson.placeName;
export const placeKinds = rulesJson.placeKinds as PlaceKind[];
export const PLACE_ICONS = { shop: 'storefront-outline-rounded', warehouse: 'warehouse-outline-rounded' } as const;

export const nameOf = (places: Place[], id: string | undefined, t: (key: string) => string) => {
  const found = places.find((p) => p.id === (id ?? MAIN));
  return found?.name || t(found ? 'places.main' : 'places.closed');
};

/** What a product has: in the shop itself, and in the other places. */
export interface Row {
  left: Availability;
  at?: Record<string, Availability>;
}
export const kept = (row: Row | undefined, place: string): Availability => (place === MAIN ? row?.left : row?.at?.[place]) ?? {};

/** What customers can buy of a product. */
export function sellable(row: Row | undefined, places: Place[]): Availability {
  const total: Availability = {};
  for (const p of places) if (p.sends) for (const [v, n] of Object.entries(kept(row, p.id))) total[v] = (total[v] ?? 0) + n!;
  return total;
}

export type Need = [product: string, variant: string, pieces: number];
export type Given = [place: string, ...Need];
/** The first place that has everything; or the one with the most of it, then the next. */
export function share(need: Need[], rows: Record<string, Row>, places: Place[]): Given[] {
  let rest = need.map(([p, v, n]) => ({ p, v, n }));
  let left = places.filter((p) => p.sends).map((p) => p.id);
  const given: Given[] = [];
  const has = (place: string, x: { p: string; v: string }) => kept(rows[x.p], place)[x.v] ?? 0;
  while (rest.length && left.length) {
    const most = (place: string) => rest.reduce((sum, x) => sum + Math.min(x.n, has(place, x)), 0);
    const best = left.reduce((a, b) => (most(b) > most(a) ? b : a));
    left = left.filter((p) => p !== best);
    for (const x of rest) {
      const took = Math.min(x.n, has(best, x));
      if (!took) continue;
      given.push([best, x.p, x.v, took]);
      x.n -= took;
    }
    rest = rest.filter((x) => x.n > 0);
  }
  return given;
}

/** A piece an order keeps, and where. */
export interface HeldLine {
  productId: string;
  color: string;
  size: string;
  quantity: number;
  /** Where it is packed; nothing: in the shop itself. */
  place?: string;
  /** It is on its way from there. */
  from?: string;
  packed?: boolean;
}
type Kept = { held?: HeldLine[]; places?: string[] };
export const placeOf = (line: Pick<HeldLine, 'place'>) => line.place ?? MAIN;

/** The places an order is packed in, with the pieces of each. Pieces that were not counted are with the first. */
export function partsOf(order: Kept & { items: Omit<HeldLine, 'place'>[] }): { place: string; lines: HeldLine[]; packed: boolean }[] {
  const held = order.held ?? [];
  const parts = [...new Set(held.map(placeOf))].map((place) => ({ place, lines: held.filter((h) => placeOf(h) === place) }));
  if (!parts.length) parts.push({ place: order.places?.[0] ?? MAIN, lines: [] });
  const known = held.map((h) => ({ ...h }));
  for (const { productId, color, size, quantity } of order.items) {
    let n = quantity;
    for (const h of known) {
      if (h.productId !== productId || h.color !== color || h.size !== size) continue;
      const took = Math.min(n, h.quantity);
      h.quantity -= took;
      n -= took;
    }
    if (n) parts[0]!.lines.push({ productId, color, size, quantity: n });
  }
  return parts.map((p) => ({ ...p, packed: p.lines.some((h) => h.packed) }));
}

/** What someone changed about the places, before it is saved. Nothing: it can be. */
export function wrongPlaces(list: PlaceDraft[]): { names: Record<number, 'missing' | 'twice'>; sends: boolean } {
  const names: Record<number, 'missing' | 'twice'> = {};
  const seen = new Set<string>();
  list.forEach((p, i) => {
    const name = p.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    if (!name && p.id !== MAIN) names[i] = 'missing';
    else if (name && seen.has(name)) names[i] = 'twice';
    seen.add(name);
  });
  return { names, sends: list.some((p) => p.sends) };
}
