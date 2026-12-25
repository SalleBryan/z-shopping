import { describe, expect, it } from 'vitest';
import type { Order } from '@/lib/account';
import { byHand, canCancel, inView, matches, mayKeep, moneyIn, orderViews } from '@/lib/admin';
import cases from '@/lib/admin.cases.json';
import { orderStatuses } from '@/lib/site-data';

const T = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`;
const order = (status: string, more: Partial<Order> = {}): Order => ({
  orderId: '20261201T100000-7f3a9c21d4e5',
  status,
  createdAt: T(1),
  items: [],
  totalCents: 5500,
  currency: 'EUR',
  shipping: { method: 'standard', area: 'france', days: [3, 5], address: { name: 'Camille', country: 'FR', phone: '+33639980142' } },
  history: [{ status: 'PENDING_PAYMENT', at: T(1) }, { status: 'PAID', at: T(1) }, ...(status === 'PAID' ? [] : [{ status, at: T(2) }])],
  locale: 'en',
  ...more,
});
const back = (status: string, day: number) => ({ id: '1', status, outcome: 'refund' as const, items: [], sendBack: 'customer' as const, history: [{ status, at: T(day) }] });

describe('search', () => {
  it.each(cases.searches)('$asked: $why', ({ asked, found }) => {
    expect(matches(cases.order, asked)).toBe(found);
  });
});

describe('the lists', () => {
  it('have every status once', () => {
    expect(orderViews.flatMap((v) => v.statuses).sort()).toEqual(orderStatuses.map((s) => s.id).sort());
  });
  it('show a return until it is settled', () => {
    const view = orderViews.find((v) => v.returns)!;
    expect(inView(order('DELIVERED', { returns: [back('REQUESTED', 5)] }), view)).toBe(true);
    expect(inView(order('DELIVERED', { returns: [back('REFUNDED', 5)] }), view)).toBe(false);
    expect(inView(order('DELIVERED'), view)).toBe(false);
  });
});

describe('what was paid first', () => {
  const first = { method: 'card', currency: 'EUR', amount: '6', cents: 600 };
  const two = (status: string, more: Partial<Order> = {}) =>
    order(status, { payment: { method: 'cash', currency: 'EUR', amount: '49', first }, history: [{ status: 'PENDING_PAYMENT', at: T(1) }, { status: 'CONFIRMED', at: T(1) }, { status, at: T(2) }], ...more });
  it('is money in once the order is confirmed', () => {
    expect(moneyIn(two('PACKED'))).toBe(true);
    expect(moneyIn(two('PENDING_PAYMENT', { history: [{ status: 'PENDING_PAYMENT', at: T(1) }] }))).toBe(false);
    expect(moneyIn(two('PACKED', { payment: { method: 'cash', currency: 'EUR', amount: '55' } }))).toBe(false);
  });
  it.each([
    ['refused', 'SHIPPED', 'always', true, true],
    ['refused before it left', 'PACKED', 'always', true, false],
    ['a change of mind, where the law gives delivery back', 'SHIPPED', 'unlessLaw', true, false],
    ['a change of mind, elsewhere', 'SHIPPED', 'unlessLaw', false, true],
    ['sold out', 'SHIPPED', undefined, false, false],
  ] as const)('may be kept: %s', (_, status, keeps, law, kept) => {
    expect(mayKeep(two(status), { id: 'x', keeps } as never, law)).toBe(kept);
  });
  it('never covers a price paid whole', () => expect(mayKeep(order('SHIPPED'), { id: 'refused', keeps: 'always' } as never)).toBe(false));
});

describe('cancelling', () => {
  it('leaves alone an order that may be being paid', () => {
    expect(canCancel(order('PENDING_PAYMENT'))).toBe(true);
    expect(canCancel(order('PENDING_PAYMENT', { holdUntil: T(1) }))).toBe(false);
  });
  it('is over once it arrived', () => {
    expect(canCancel(order('SHIPPED'))).toBe(true);
    expect(canCancel(order('DELIVERED'))).toBe(false);
    expect(canCancel(order('CANCELLED'))).toBe(false);
  });
});

describe('telling a customer by hand', () => {
  const soon = new Date(T(3));
  it('says where the order is, in their language, addressed to them', () => {
    const said = byHand(order('SHIPPED', { locale: 'fr' }), undefined, soon)!;
    expect(said.text).toContain('7F3A9C21 est en route');
    expect(said.text).toContain('/fr/account/order/?id=20261201T100000-7f3a9c21d4e5');
    expect(said.link).toMatch(/^https:\/\/wa\.me\/33639980142\?text=Votre%20commande/);
  });
  it('lets someone without an account find the order from the link', () => {
    const said = byHand(order('SHIPPED', { locale: 'fr', guest: {} }), undefined, soon)!;
    expect(said.text).toContain('?id=20261201T100000-7f3a9c21d4e5&guest=1');
  });
  it('can be read in another language, while they still get their own', () => {
    const said = byHand(order('SHIPPED', { locale: 'fr' }), 'en', soon)!;
    expect(said.reading).toContain('is on its way');
    expect(said.text).toContain('est en route');
    expect(said.link).toContain('text=Votre%20commande');
    expect(byHand(order('SHIPPED', { locale: 'fr' }), 'fr', soon)).not.toHaveProperty('reading');
  });
  it('says it is late once it is', () => {
    expect(byHand(order('SHIPPED'), undefined, new Date(T(20)))!.text).toContain('running late');
  });
  it('has nothing to say before it is paid, or about what they did themselves', () => {
    expect(byHand(order('PENDING_PAYMENT', { history: [{ status: 'PENDING_PAYMENT', at: T(1) }] }), undefined, soon)).toBeUndefined();
    expect(byHand(order('DELIVERED', { returns: [back('REQUESTED', 5)] }), undefined, soon)).toBeUndefined();
  });
  it('is about the return that moved last', () => {
    expect(byHand(order('DELIVERED', { returns: [back('REFUNDED', 9), back('ACCEPTED', 6)] }), undefined, soon)!.text).toContain('given back the money');
  });
  it('writes to the number they chose for updates, and has no link without one', () => {
    expect(byHand(order('SHIPPED', { updates: { channel: 'sms', phone: '+237671234567' } }), undefined, soon)!.link).toContain('wa.me/237671234567');
    expect(byHand(order('SHIPPED', { shipping: { method: 'standard', address: { name: 'Camille', country: 'FR' } } }), undefined, soon)).not.toHaveProperty('link');
  });
});
