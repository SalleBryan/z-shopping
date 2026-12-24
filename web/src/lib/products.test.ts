import { describe, expect, it } from 'vitest';
import { BASE_CURRENCY } from '@/lib/market';
import { abroad, inList, moved, readPrice, rules, standing, surprising } from '@/lib/products';
import { repriced, type CartLine } from '@/stores/cart';

describe('a typed price', () => {
  it.each([['55', 55], [' 1 250 ', 1250], ['1 250 000', 1250000], ['12.500', 12500], ['12,500', 12500], ["1'000", 1000], [String(rules.maxPrice), rules.maxPrice]])('reads %s', (typed, price) => expect(readPrice(typed)).toBe(price));
  it.each(['', '0', '-5', '9.5', '12,50', '1.2345', 'abc', '5 5', String(rules.maxPrice + 1), '1e3'])('refuses "%s"', (typed) => expect(readPrice(typed)).toBeUndefined());
});

describe('changing a price', () => {
  it('asks about a price that looks like a slip', () => {
    const limits = [55 * rules.askBelow, 55 * rules.askAbove] as const;
    expect([surprising(55, 5), surprising(55, 550), surprising(55, limits[0]), surprising(55, limits[1]), surprising(55, 60)]).toEqual([true, true, false, false, false]);
  });
  it('moves by a percentage to a whole price, or not at all', () => {
    expect([moved(50, 10), moved(50, -10), moved(1, 10), moved(1, -20), moved(rules.maxPrice, 20)]).toEqual([55, 45, undefined, undefined, undefined]);
  });
  it('says where a price stands only among enough others', () => {
    const others = Array.from({ length: rules.compareFrom }, (_, i) => 10 * (i + 1));
    expect(standing(25, others)).toEqual({ below: 2, of: others.length });
    expect(standing(25, others.slice(1))).toBeUndefined();
  });
  it('shows each other currency once, and never the shop\'s own', () => {
    const seen = abroad(50).map((x) => x.currency);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).not.toContain(BASE_CURRENCY);
  });
});

it('lists what still has the price of the files, until someone says it is right', () => {
  expect([inList({ placeholder: true }, 'check'), inList({ placeholder: true, priced: true }, 'check'), inList({}, 'check')]).toEqual([true, false, false]);
  expect([inList({ hidden: true }, 'hidden'), inList({}, 'hidden'), inList({ hidden: true }, 'all')]).toEqual([true, false, true]);
});

it('keeps in the bag what a piece cost when it was put there', () => {
  const line = { id: 'a', unitPrice: 50 } as CartLine;
  const dearer = repriced(line, 60);
  expect(dearer).toMatchObject({ unitPrice: 60, was: 50 });
  expect(repriced(dearer, 70)).toMatchObject({ unitPrice: 70, was: 50 });
  expect(repriced(dearer, 50)).toEqual({ id: 'a', unitPrice: 50 });
});
