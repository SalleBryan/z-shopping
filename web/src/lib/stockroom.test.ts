import { describe, expect, it } from 'vitest';
import { after, BOXES, boxesFor, byNeed, inStockList, levelOf, lowFrom, most, netOf, onShelf, piecesOf, standOf } from '@/lib/stockroom';

const plenty = lowFrom + 5;
const shoe = (left: Record<string, number>, more: { waiting?: Record<string, number>; hidden?: boolean } = {}) => ({ colors: [{ id: 'black' }], sizes: ['41', '42'], waiting: {}, left, ...more });

describe('how a product stands', () => {
  it('a size is low from the number shoppers are told', () => {
    expect([undefined, 0, 1, lowFrom, lowFrom + 1].map(levelOf)).toEqual(['open', 'gone', 'low', 'low', 'fine']);
  });
  it('counts the sizes at each level, and the pieces', () => {
    expect(standOf(shoe({ 'black|41': 0, 'black|42': plenty, 'red|41': 9 }, { waiting: { 'black|42': 2 } }))).toEqual({ at: { open: 0, gone: 1, low: 0, fine: 1 }, left: plenty, waiting: 2, level: 'low' });
  });
  it('is sold out or not counted only as a whole', () => {
    expect([shoe({}), shoe({ 'black|41': 0, 'black|42': 0 }), shoe({ 'black|41': 0 }), shoe({ 'black|41': plenty }), shoe({ 'black|41': plenty, 'black|42': 1 })].map((p) => standOf(p).level)).toEqual(['open', 'gone', 'low', 'fine', 'low']);
  });
});

describe('the lists', () => {
  const lists = (p: ReturnType<typeof shoe>) => (['all', 'low', 'gone', 'open'] as const).filter((x) => inStockList(p, x));
  it.each([
    [{}, ['all', 'open']],
    [{ 'black|41': plenty }, ['all', 'open']],
    [{ 'black|41': 0 }, ['all', 'low', 'open']],
    [{ 'black|41': 0, 'black|42': 0 }, ['all', 'gone']],
    [{ 'black|41': plenty, 'black|42': plenty }, ['all']],
  ])('%j is in %j', (left, found) => expect(lists(shoe(left))).toEqual(found));
  it('what is off sale needs nothing', () => expect(lists(shoe({ 'black|41': 0, 'black|42': 0 }, { hidden: true }))).toEqual(['all']));
  it('the most sold out come first, then the lowest', () => {
    const [none, one, low] = [shoe({ 'black|41': 0, 'black|42': 1 }), shoe({ 'black|41': 0, 'black|42': plenty }), shoe({ 'black|41': 1, 'black|42': plenty })];
    expect([low, one, none].sort(byNeed)).toEqual([none, one, low]);
  });
});

describe('what is sent', () => {
  const p = shoe({ 'black|41': 5 }, { waiting: { 'black|41': 2, 'black|42': 1 } });
  it('what arrived, without the sizes left at nothing', () => expect(piecesOf('arrived', { 'black|41': 3, 'black|42': 0 }, p)).toEqual({ 'black|41': 3 }));
  it('a count is of the sold pieces too, and only its difference matters', () => {
    expect(onShelf(p, 'black|41')).toBe(7);
    expect(piecesOf('counted', { 'black|41': 7 }, p)).toEqual({});
    expect(piecesOf('counted', { 'black|41': 6 }, p)).toEqual({ 'black|41': -1 });
  });
  it('a first count is always news', () => {
    expect(onShelf(p, 'black|42')).toBeUndefined();
    expect(piecesOf('counted', { 'black|42': 1 }, p)).toEqual({ 'black|42': 0 });
    expect(piecesOf('counted', { 'black|42': 4 }, p)).toEqual({ 'black|42': 3 });
  });
  it('is never left below nothing or above the most', () => expect([after(2, -5), after(undefined, 3), after(most, 1)]).toEqual([0, 3, most]));
  it('says by how much a change moved it', () => expect(netOf({ at: '', by: '', what: 'arrived', pieces: [{ variant: 'a', was: 2, now: 5 }, { variant: 'b', now: 4 }] })).toBe(7));
});

describe('the shelves', () => {
  it('have a box for each piece while they fit, then one for several', () => {
    expect([boxesFor(0, 3), boxesFor(3, 3), boxesFor(BOXES, BOXES), boxesFor(24, 24), boxesFor(1, 24)]).toEqual([0, 3, BOXES, BOXES, 1]);
  });
});
