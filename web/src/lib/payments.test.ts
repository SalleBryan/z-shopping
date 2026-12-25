import { describe, expect, it } from 'vitest';
import examples from './payments.cases.json';
import en from '@/i18n/en.json';
import { deliveryAreas } from '@/lib/delivery-areas';
import { choosePayment, forGuests, paymentMethod, paymentMethods, shopPayments, walletNames, waysToPay, wholeOf, type ShopPayment } from '@/lib/payments';
import { shop } from '@/lib/shop';

describe('ways to pay', () => {
  it.each(examples.cases)('offers the right ones $why', ({ currency, from, to, area, total, ways }) => {
    const found = waysToPay({ payer: from, receiver: to, area, cents: Math.round(total * 100) }, examples.methods, currency);
    // Providers are only off in a deployed build.
    expect(found.map((w) => [w.method, w.amount, w.currency])).toEqual(ways);
  });
  const withFirst = (first: unknown, only?: string[]) => examples.methods.filter((m) => !only || only.includes(m.id)).map((m) => (m.id === 'cash' ? { ...m, first } : m)) as ShopPayment[];
  it.each(examples.firsts)('a part before it leaves: $why', ({ first, with: only, currency, from, to, total, delivery, cents, amount, ways, offered = true }) => {
    const cash = waysToPay({ payer: from, receiver: to, area: 'town', cents: Math.round(total * 100), delivery: delivery * 100 }, withFirst(first, only), currency).find((w) => w.method === 'cash');
    expect(!!cash).toBe(offered);
    if (cash) expect([cash.first?.cents ?? 0, cash.amount, cash.first?.ways.map((w) => [w.method, w.amount, w.currency]) ?? []]).toEqual([cents, amount, ways ?? []]);
  });
  it('keeps how each part is paid, and never asks for more first than was shown', () => {
    const offers = waysToPay({ payer: 'CM', receiver: 'CM', area: 'town', cents: 28500, delivery: 500 }, withFirst('delivery'), 'EUR');
    const kept = { method: 'cash', currency: 'XAF', amount: '183675', first: { method: 'card', provider: 'stripe', currency: 'EUR', amount: '5', cents: 500 } };
    expect(choosePayment({ method: 'cash', first: { method: 'card', cents: 500 } }, offers)).toEqual(kept);
    expect(choosePayment(kept, offers)).toEqual(kept);
    expect(choosePayment({ method: 'cash', first: { method: 'card', cents: 499 } }, offers)).toBeUndefined();
    expect(choosePayment({ method: 'cash' }, offers)).toBeUndefined();
    expect(choosePayment({ method: 'gold' }, offers)).toBeUndefined();
  });
  it('adds up two parts in the same money only', () => {
    const first = { method: 'card', currency: 'EUR', amount: '5.50', cents: 550 };
    expect(wholeOf({ method: 'cash', currency: 'EUR', amount: '80', first })).toBe('85.50');
    expect(wholeOf({ method: 'cash', currency: 'XAF', amount: '80', first })).toBeUndefined();
  });
  it.each(examples.guests)('without an account: $why', ({ rule, from, left }) => {
    const methods = from.map((id) => examples.methods.find((m) => m.id === id)!);
    expect(forGuests(methods, rule)?.map((m) => m.id) ?? null).toEqual(left);
  });
  it('names the wallets of a country', () => {
    expect(walletNames('CM')).toEqual(['MTN MoMo', 'Orange Money']);
    expect(walletNames('FR')).toEqual([]);
  });
  it('has a name and a line of explanation for every way', () => {
    for (const m of paymentMethods) expect(en, m.id).toHaveProperty([`payment.${m.id}.note`]);
    for (const m of shopPayments) expect(paymentMethod(m.id), m.id).toBeDefined();
  });
  it('lets an order in this shop\'s own country be paid', () => {
    const area = deliveryAreas.find((a) => a.countries !== '*' && a.countries.includes(shop.country))!.id;
    expect(waysToPay({ payer: shop.country, receiver: shop.country, area, cents: 5000 }).length).toBeGreaterThan(0);
  });
});
