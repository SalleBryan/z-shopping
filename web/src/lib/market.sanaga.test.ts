// The same market rules in a shop that prices in francs (see market.test.ts for one in euros).
import { describe, expect, it, vi } from 'vitest';

vi.mock('@shop/shop.json', async () => ({ default: (await import('@/shops/maison-sanaga/shop.json')).default }));

describe('a shop that prices in XAF', async () => {
  const { convertAmount, convertPrice, currencyFor, pageCountry } = await import('@/lib/market');
  const { DEFAULT_LOCALE, createI18n } = await import('@/lib/i18n');

  it('leaves its own prices alone and converts for shoppers elsewhere', () => {
    expect(convertPrice(18_500, 'XAF')).toBe(18_500);
    expect(convertPrice(65_600, 'EUR')).toBe(100);
    // A fee this small keeps its cents.
    expect(convertPrice(1500, 'EUR')).toBe(2.3);
    expect(convertAmount(655.957, 'EUR')).toBeCloseTo(1);
  });
  it('shows a country without a rate the shop\'s own currency', () => {
    expect(currencyFor('KP')).toBe('XAF');
    expect(currencyFor('FR')).toBe('EUR');
  });
  it('assumes a shopper it cannot place is at home', () => expect(pageCountry()).toBe('CM'));
  it('opens in French, under its own name', () => {
    expect(DEFAULT_LOCALE).toBe('fr');
    expect(createI18n('fr').t('auth.welcome')).toBe('Votre compte chez Maison Sanaga');
  });
  it('writes amounts without cents', () => expect(createI18n('fr').price(18_500).replace(/\s/g, ' ')).toBe('18 500 XAF'));
});
