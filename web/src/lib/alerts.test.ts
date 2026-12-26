import { describe, expect, it } from 'vitest';
import cases from './alerts.cases.json';
import messages from '@/data/messages.json';
import rules from '@/data/alerts.json';
import { cheapEnough, howMany, maskPhone, peopleIn, priceNews, priceToTell, toldOnceIn } from './alerts';
import { byDemand, inStockList } from './stockroom';

describe('alerts, as the API sends them', () => {
  it.each(cases.cheaper)('a price of $now tells who asked at $asked: $told', ({ asked, now, told }) => expect(cheapEnough(asked, now)).toBe(told));
  it.each(cases.people)('$left left, $asked waiting, $told told lately: $next more', ({ left, asked, told, next }) => expect(howMany(left ?? undefined, asked, told)).toBe(next));
  it('names the highest whole price that is told', () => {
    for (const asked of [19, 55, 99, 120, 45000, 185000]) {
      expect(cheapEnough(asked, priceToTell(asked))).toBe(true);
      expect(cheapEnough(asked, priceToTell(asked) + 1)).toBe(false);
    }
  });
  it('has rules that make sense', () => {
    expect(rules.leastDrop).toBeGreaterThan(0);
    expect(rules.hours[0]).toBeLessThan(rules.hours[1]!);
    expect(Object.keys(messages.alerts)).toEqual(['back', 'price']);
  });
});

describe('what the shop sees', () => {
  const asked = { 'black|S': 5, 'black|M': 2, 'white|S': 1 };
  it('counts people, and who hears once pieces are in', () => {
    expect(peopleIn(asked)).toBe(8);
    expect(peopleIn(undefined)).toBe(0);
    const was = { 'black|S': 0, 'black|M': 0, 'white|S': 4 };
    expect(toldOnceIn(asked, was, was)).toBe(0);
    expect(toldOnceIn(asked, was, { ...was, 'black|S': 1 })).toBe(3);
    expect(toldOnceIn(asked, was, { ...was, 'black|S': 9, 'black|M': 1 })).toBe(7);
    // White was never sold out, so nothing changes for whoever asked.
    expect(toldOnceIn(asked, was, { ...was, 'white|S': 9 })).toBe(0);
  });
  it('says who hears of a price, and from which one', () => {
    const at = { '12000': 3, '10000': 1 };
    expect(priceNews(at, 120)).toEqual({ people: 4, told: 0, from: 114 });
    expect(priceNews(at, 114).told).toBe(3);
    expect(priceNews(at, 95).told).toBe(4);
    expect(priceNews(undefined, 95)).toEqual({ people: 0, told: 0, from: 0 });
  });
  it('lists the products somebody waits for, most wanted first, without those off sale', () => {
    const product = (n?: number, hidden = false) => ({ colors: [{ id: 'black' }], sizes: ['S'], left: {}, waiting: {}, hidden, ...(n ? { asked: { 'black|S': n } } : {}) });
    expect([product(), product(2), product(2, true)].map((p) => inStockList(p, 'asked'))).toEqual([false, true, false]);
    expect([product(1), product(4), product()].sort(byDemand).map((p) => peopleIn(p.asked))).toEqual([4, 1, 0]);
  });
  it('does not show a whole number', () => expect(maskPhone('+33612345678')).toBe('+336\u00a0···\u00a078'));
});
