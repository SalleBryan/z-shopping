import { describe, expect, it } from 'vitest';
import type { Order } from '@/lib/account';
import { lastDay, refundBy, refundedCents, refundOf, returnable, returnReasons, returnSteps, returnTerms, returnWindow, standing, type OrderReturn, type ReturnItem } from '@/lib/returns';
import { refunds, terms } from '@/lib/returns.cases.json';
import type { FirstPart } from '@/lib/payments';

const day = (iso: string) => new Date(`${iso}T10:00:00`);
const ymd = (d?: Date) => d && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const orderTo = (country: string, more: Partial<Order> = {}): Order => ({
  orderId: '20261201T100000-a1b2c3d4e5f6',
  status: 'DELIVERED',
  createdAt: day('2026-11-28').toISOString(),
  items: [{ productId: 'polo', name: 'Polo', size: 'M', color: 'black', quantity: 2, unitPriceCents: 5500 }],
  totalCents: 11000,
  currency: 'EUR',
  shipping: { method: 'standard', address: { name: 'Test', country } as NonNullable<Order['shipping']>['address'] },
  history: [{ status: 'DELIVERED', at: day('2026-12-01').toISOString() }],
  ...more,
});
const back = (list: unknown[][]): ReturnItem[] => list.map(([productId, quantity, reason]) => ({ productId, quantity, reason, size: 'M', color: 'black' }) as ReturnItem);
const asked = (order: Order, items: ReturnItem[], more: Partial<OrderReturn> = {}): OrderReturn => {
  const { cents, amount, currency } = refundOf(order, items);
  return { id: '1', status: 'REQUESTED', outcome: 'refund', items, sendBack: 'customer', refund: { cents, amount, currency }, history: [], ...more };
};

describe('return terms', () => {
  it.each(terms)('$why', ({ own, ownRefund, home, to, on, last, paid, sendBack, delivery }) => {
    const shopTerms = { days: own, refundDays: ownRefund, sendBack: 'customer' as const, outcomes: ['refund' as const] };
    const found = returnTerms(to, day(on), shopTerms, home);
    expect(found.sendBack).toBe(sendBack);
    expect(found.delivery).toBe(delivery);
    expect(ymd(lastDay(day(on), found.within, to))).toBe(last);
    expect(ymd(lastDay(day(on), found.refund, to))).toBe(paid);
  });

  it('is open until the end of the last day', () => {
    const order = orderTo('FR');
    expect(returnWindow(order, day('2026-12-15')).state).toBe('open');
    expect(returnWindow(order, new Date('2026-12-15T23:59:00')).state).toBe('open');
    expect(returnWindow(order, new Date('2026-12-16T00:00:00')).state).toBe('closed');
    expect(returnWindow({ ...order, status: 'SHIPPED' }).state).toBe('early');
  });

  it('keeps the terms it was placed under', () => {
    const kept = { days: 60, refundDays: 3, sendBack: 'shop' as const, outcomes: ['refund' as const] };
    const order = { ...orderTo('FR'), returnTerms: kept };
    expect(returnWindow(order, day('2026-12-20'))).toMatchObject({ state: 'open', terms: { within: { days: 60 }, sendBack: 'shop' } });
    const received = { ...asked(order, back([['polo', 1, 'too_big']])), history: [{ status: 'RECEIVED', at: day('2026-12-10').toISOString() }] };
    expect(ymd(refundBy(order, received))).toBe('2026-12-13');
  });

  it('says when the money is due once the pieces are back, for money only', () => {
    const order = orderTo('FR');
    const ret = asked(order, back([['polo', 1, 'too_big']]));
    expect(refundBy(order, ret)).toBeUndefined();
    const received = { ...ret, history: [{ status: 'RECEIVED', at: day('2026-12-10').toISOString() }] };
    expect(ymd(refundBy(order, received))).toBe('2026-12-24');
    expect(refundBy(order, { ...received, outcome: 'exchange' })).toBeUndefined();
  });
});

describe('what comes back', () => {
  it.each(refunds)('$why', ({ to, items, delivery, back: now, before, cents, amount, ...rest }) => {
    const lines = (items as [string, number, number, number?][]).map(([productId, unitPriceCents, quantity, offCents = 0]) => ({ productId, name: productId, size: 'M', color: 'black', quantity, unitPriceCents, offCents }));
    const totalCents = lines.reduce((n, l) => n + l.unitPriceCents * l.quantity - l.offCents, delivery);
    const { method, country, currency, area, paid, first } = rest as { method?: string; country?: string; currency?: string; area?: string; paid?: string; first?: FirstPart };
    const order = orderTo(to, { items: lines, shippingCents: delivery, totalCents });
    order.shipping!.area = area;
    order.payment = { method: method ?? 'card', provider: method === 'cash' ? undefined : 'x', currency: currency ?? 'EUR', amount: paid ?? String(totalCents / 100), ...(country ? { country } : {}), ...(first ? { first } : {}) };
    if (before) order.returns = [asked(order, back(before))];
    expect(refundOf(order, back(now))).toMatchObject({ cents, amount, currency: currency ?? 'EUR' });
  });

  it('gives delivery back with everything, not with a part of it', () => {
    // The shop is in France, so its own law applies wherever it sends to.
    const order = orderTo('US', { shippingCents: 600, totalCents: 11600 });
    expect(refundOf(order, back([['polo', 2, 'too_big']])).delivery).toBe(600);
    expect(refundOf(order, back([['polo', 1, 'damaged']])).delivery).toBe(0);
  });

  it('counts pieces once, and frees those of a return that ended', () => {
    const order = orderTo('FR');
    const one = asked(order, back([['polo', 1, 'too_big']]));
    expect(returnable({ ...order, returns: [one] })[0]!.left).toBe(1);
    expect(returnable({ ...order, returns: [one, { ...one, id: '2' }] })[0]!.left).toBe(0);
    expect(returnable({ ...order, returns: [{ ...one, status: 'CANCELLED' }] })[0]!.left).toBe(2);
    expect(standing({ returns: [{ ...one, status: 'REFUSED' }] })).toEqual([]);
  });

  it('adds up what was really given back', () => {
    const order = orderTo('FR');
    const ret = asked(order, back([['polo', 1, 'too_big']]));
    expect(refundedCents({ returns: [ret] })).toBe(0);
    expect(refundedCents({ returns: [{ ...ret, status: 'REFUNDED' }] })).toBe(5500);
    expect(refundedCents({})).toBe(0);
  });
});

it('the steps only lead to steps there are', () => {
  const ids = returnSteps.map((s) => s.id);
  for (const s of returnSteps) expect(ids).toEqual(expect.arrayContaining(s.next));
  expect(new Set(returnReasons.map((r) => r.id)).size).toBe(returnReasons.length);
});
