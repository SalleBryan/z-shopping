import { describe, expect, it } from 'vitest';
import examples from './payments.cases.json';
import en from '@/i18n/en.json';
import { deliveryAreas } from '@/lib/delivery-areas';
import { forGuests, paymentMethod, paymentMethods, shopPayments, walletNames, waysToPay } from '@/lib/payments';
import { shop } from '@/lib/shop';

describe('ways to pay', () => {
  it.each(examples.cases)('offers the right ones $why', ({ currency, from, to, area, total, ways }) => {
    const found = waysToPay({ payer: from, receiver: to, area, cents: Math.round(total * 100) }, examples.methods, currency);
    // Providers are only off in a deployed build.
    expect(found.map((w) => [w.method, w.amount, w.currency])).toEqual(ways);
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
