import { describe, expect, it } from 'vitest';
import type { Order } from '@/lib/account';
import { receiptOf } from '@/lib/receipt';

const T = (h: number) => `2026-12-09T${h}:00:00.000Z`;
const order = (steps: string[], payment?: Order['payment']): Order => ({
  orderId: 'x-abcdef12',
  status: steps.at(-1)!,
  createdAt: T(10),
  items: [],
  totalCents: 28550,
  currency: 'EUR',
  history: steps.map((status, i) => ({ status, at: T(10 + i) })),
  ...(payment ? { payment } : {}),
});
const card = { method: 'card', provider: 'p', currency: 'EUR', amount: '285.50' };
const cash = { method: 'cash', currency: 'XAF', amount: '187275' };
const attempt = (id: string, state: 'failed' | 'paid' | 'open') => ({ ...card, id, state, at: T(10), url: 'https://pay.example' });

describe('receiptOf', () => {
  it('is a receipt once an online payment is confirmed, with the number of the payment that worked', () => {
    const paid = order(['PENDING_PAYMENT', 'PAID', 'PACKED'], { ...card, attempts: [attempt('one', 'failed'), attempt('two', 'paid')] });
    expect(receiptOf(paid)).toEqual({ state: 'paid', sum: { amount: 285.5, currency: 'EUR' }, method: 'card', paidAt: T(11), reference: 'two' });
  });

  it('is not one while the payment is awaited, even with a way picked', () => {
    expect(receiptOf(order(['PENDING_PAYMENT'])).state).toBe('unpaid');
    expect(receiptOf(order(['PENDING_PAYMENT'], { ...card, attempts: [attempt('one', 'open')] }))).toEqual({ state: 'unpaid', sum: { amount: 285.5, currency: 'EUR' }, method: 'card' });
  });

  it('keeps cash due until the parcel is handed over, in the money the courier collects', () => {
    expect(receiptOf(order(['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPED'], cash))).toEqual({ state: 'due', sum: { amount: 187275, currency: 'XAF' }, method: 'cash' });
    const steps = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'];
    expect(receiptOf(order(steps, { ...cash, paidAt: T(20) }))).toMatchObject({ state: 'paid', paidAt: T(20) });
    expect(receiptOf(order(steps, cash))).toMatchObject({ state: 'paid', paidAt: T(14) });
  });

  it('never claims a cancelled order was paid', () => {
    expect(receiptOf(order(['PENDING_PAYMENT', 'CANCELLED'], card))).not.toHaveProperty('paidAt');
    expect(receiptOf(order(['PENDING_PAYMENT', 'PAID', 'CANCELLED'], card)).state).toBe('cancelled');
  });

  it('reads an order from before payments were kept by its steps', () => {
    expect(receiptOf(order(['PENDING_PAYMENT', 'PAID']))).toEqual({ state: 'paid', sum: { amount: 285.5, currency: 'EUR' }, paidAt: T(11) });
    expect(receiptOf(order(['PENDING_PAYMENT', 'CONFIRMED'])).state).toBe('due');
  });

  it('lists what was given back, but not what is only asked for', () => {
    const back = (status: string) => ({ id: '1', status, outcome: 'refund' as const, items: [], sendBack: 'shop' as const, refund: { cents: 5000, amount: '50', currency: 'EUR' }, history: [{ status, at: T(20) }] });
    const paid = order(['PENDING_PAYMENT', 'PAID'], card);
    expect(receiptOf({ ...paid, returns: [back('RECEIVED'), back('REFUNDED')] }).refunds).toEqual([{ amount: 50, currency: 'EUR', at: T(20) }]);
    expect(receiptOf({ ...paid, returns: [back('RECEIVED')] })).not.toHaveProperty('refunds');
  });
});
