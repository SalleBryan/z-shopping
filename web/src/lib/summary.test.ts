import { describe, expect, it } from 'vitest';
import type { Order } from '@/lib/account';
import { MESSAGES } from '@/lib/i18n';
import { costAt, daysAfter, daysOf, holders, profitOf, rules, soldIn, uncostedIn, usualFor, type CashDue, type Cost, type SummaryDay } from '@/lib/summary';
import cases from './summary.cases.json';

const day = (day: string, sales: number): SummaryDay => ({ day, orders: sales ? 1 : 0, cancelled: 0, pieces: 1, sales, costed: 0, cost: 0, best: [] });
const run = (...sales: number[]) => sales.map((n, i) => day(daysAfter('2026-12-01', i), n));

describe('the days', () => {
  for (const c of cases.costs) it(`cost: ${c.why}`, () => expect(costAt(c.costs, c.at) ?? null).toBe(c.cents));
  for (const c of cases.days)
    it(c.why, () => {
      const orders = c.orders as unknown as Order[];
      const costs = c.costs as Record<string, Cost[]>;
      expect(daysOf(orders, costs, c.today, c.country)).toEqual(c.days);
      expect(uncostedIn(orders, costs)).toEqual(c.uncosted);
      expect(soldIn(orders)).toEqual(c.sold);
    });
});

describe('a usual day', () => {
  const week = [100, 0, 300, 200, 100, 200, 200];
  it('is the middle one of those before', () => expect(usualFor(run(...week, 0), '2026-12-08', '2026-12-09')?.sales).toBe(200));
  it('says nothing with too few days, or too few sales', () => {
    expect(usualFor(run(...week.slice(1), 500), '2026-12-07', '2026-12-08')).toBeUndefined();
    expect(usualFor(run(0, 0, 0, 100, 100, 100, 100, 500), '2026-12-08', '2026-12-09')).toBeUndefined();
  });
  it('is more or less from a quarter on', () => {
    for (const [sales, than] of [[250, 'more'], [249, 'same'], [151, 'same'], [150, 'less'], [0, 'less']] as const) expect(usualFor(run(...week, sales), '2026-12-08', '2026-12-09')).toEqual({ sales: 200, than });
  });
  it('is not held against a day that is not over', () => expect(usualFor(run(...week, 0), '2026-12-08', '2026-12-08')).toEqual({ sales: 200 }));
  it('looks back no further than the rules say', () => expect(usualFor(run(...Array<number>(10).fill(9000), ...Array<number>(rules.usual.over).fill(100), 100), daysAfter('2026-12-01', 10 + rules.usual.over), '2027-12-31')?.sales).toBe(100));
  it('can be read from what is asked for', () => expect(rules.days).toBeGreaterThanOrEqual(rules.chart + rules.usual.over));
});

describe('profit', () => {
  it('waits until most of the sales have a cost', () => {
    expect(profitOf({ sales: 1000, costed: 799, cost: 300 })).toEqual({ known: 0.799 });
    expect(profitOf({ sales: 1000, costed: 800, cost: 300 })).toEqual({ known: 0.8, profit: 500 });
    expect(profitOf({ sales: 0, costed: 0, cost: 0 })).toEqual({ known: 0 });
  });
  it('can be a loss, and is added up over days', () => expect(profitOf({ sales: 100, costed: 100, cost: 150 }, { sales: 100, costed: 100, cost: 60 }).profit).toBe(-10));
});

it('groups cash by who has it, late first', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const due = (orderId: string, amount: string, since: string, more: Partial<CashDue> = {}): CashDue => ({ orderId, customer: 'c', amount, currency: 'XAF', since: `2026-12-${since}T10:00:00Z`, carrier: false, ...more });
  const found = holders([due('a', '9000', '10', { who: 'Awa' }), due('b', '1000', '10', { who: 'Paul' }), due('c', '2000', '07', { who: 'paul' }), due('d', '500', '10'), due('e', '50', '09', { who: 'Paul', currency: 'EUR' })], now);
  expect(found.map((h) => [h.who, h.currency, h.amount, h.orders.map((o) => o.orderId).join(''), h.late])).toEqual([
    ['paul', 'XAF', 3000, 'cb', 3],
    ['Awa', 'XAF', 9000, 'a', undefined],
    [undefined, 'XAF', 500, 'd', undefined],
    ['Paul', 'EUR', 50, 'e', undefined],
  ]);
});

it('has every word it needs', () => {
  for (const words of Object.values(MESSAGES)) for (const key of ['more', 'less', 'same']) expect(`summary.than.${key}` in words).toBe(true);
});
