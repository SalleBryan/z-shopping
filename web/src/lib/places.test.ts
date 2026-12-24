import { describe, expect, it } from 'vitest';
import cases from './places.cases.json';
import { MAIN, nameOf, ONE_PLACE, partsOf, sellable, share, wrongPlaces, type Need, type Place, type Row } from '@/lib/places';
import { everywhere, inStockList, refillFrom, shelfOf } from '@/lib/stockroom';

const places = cases.places as Place[];
const rows = cases.rows as unknown as Record<string, Row>;

describe('the same examples as the API', () => {
  it.each(Object.entries(cases.sellable))('what customers can buy of the %s', (product, left) => expect(sellable(rows[product], places)).toEqual(left));
  it.each(cases.share.map((c) => [c.why, c] as const))('share: %s', (_, c) => expect(share(c.need as Need[], rows, places)).toEqual(c.given));
});

describe('an order in several places', () => {
  const [coat, polo] = [{ productId: 'coat', color: 'black', size: 'M', quantity: 2 }, { productId: 'polo', color: 'cream', size: 'M', quantity: 1 }];
  it('is one part when it is all in one place, or was made before there were several', () => {
    expect(partsOf({ items: [coat, polo] })).toEqual([{ place: MAIN, lines: [coat, polo], packed: false }]);
    expect(partsOf({ items: [coat], places: ['b'], held: [{ ...coat, place: 'b' }] })).toEqual([{ place: 'b', lines: [{ ...coat, place: 'b' }], packed: false }]);
  });
  it('has a part for each place, each packed by itself', () => {
    const parts = partsOf({ items: [coat, polo], places: ['b', MAIN], held: [{ ...coat, place: 'b', packed: true }, polo] });
    expect(parts.map((p) => [p.place, p.packed, p.lines.length])).toEqual([['b', true, 1], [MAIN, false, 1]]);
  });
  it('what nobody counts goes with the first part', () => {
    const parts = partsOf({ items: [coat, polo], places: ['b'], held: [{ ...coat, place: 'b', quantity: 1 }] });
    expect(parts).toEqual([{ place: 'b', packed: false, lines: [{ ...coat, place: 'b', quantity: 1 }, { ...coat, quantity: 1 }, polo] }]);
  });
});

describe('the list of places', () => {
  const t = (key: string) => key;
  it('calls the shop itself by a word until it has a name, and says when a place was closed', () => {
    expect([MAIN, undefined, 'gone'].map((id) => nameOf(ONE_PLACE, id, t))).toEqual(['places.main', 'places.main', 'places.closed']);
    expect(nameOf([{ ...ONE_PLACE[0]!, name: 'Akwa' }], MAIN, t)).toBe('Akwa');
  });
  it('needs a name for each other place, none of them twice, and one that sends', () => {
    const b = { name: ' Depot  A', kind: 'warehouse', sends: true } as const;
    expect(wrongPlaces([ONE_PLACE[0]!, b])).toEqual({ names: {}, sends: true });
    expect(wrongPlaces([{ ...ONE_PLACE[0]!, sends: false }, { ...b, name: 'depot a', sends: false }, { ...b, sends: false }, { ...b, name: ' ', sends: false }])).toEqual({ names: { 2: 'twice', 3: 'missing' }, sends: false });
  });
});

describe('a product in several places', () => {
  const list: Place[] = [...ONE_PLACE, { id: 'b', name: 'B', kind: 'warehouse', sends: true }, { id: 'c', name: 'C', kind: 'warehouse', sends: false }];
  const p = { colors: [{ id: 'x' }], sizes: ['1', '2'], left: { 'x|1': 0, 'x|2': 90 }, waiting: { 'x|1': 1 }, at: { b: { left: { 'x|1': 2 }, waiting: { 'x|1': 2 } }, c: { left: { 'x|1': 50, 'x|2': 5 }, waiting: {} } } };
  it('the whole shop has what customers can buy, and all that waits to be packed', () => expect(everywhere(p, list)).toEqual({ left: { 'x|1': 2, 'x|2': 90 }, waiting: { 'x|1': 3 } }));
  it('a place without any has an empty shelf', () => expect(shelfOf(p, 'd')).toEqual({ left: {}, waiting: {} }));
  it('is refilled from where most of what runs low is', () => {
    expect(refillFrom(p, MAIN, list, ['x|1', 'x|2'])).toEqual({ place: 'c', pieces: { 'x|1': 50 } });
    expect(refillFrom(p, 'c', list, ['x|1', 'x|2'])).toBeUndefined();
  });
  it('is on the way while a move is open', () => {
    const move = { id: 'm', from: 'c', to: MAIN, at: '', by: '', pieces: { 'x|1': 1 } };
    expect([undefined, [], [move]].map((moves) => inStockList({ ...p, moves }, 'moving'))).toEqual([false, false, true]);
  });
});
