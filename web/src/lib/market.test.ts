import { describe, expect, it } from 'vitest';
import { COUNTRIES, convertAmount, convertPrice, currencyDisplay, currencyFor, ownCurrency } from '@/lib/market';

describe('market', () => {
  it('shows a country in its own currency when there is a rate for it', () => {
    expect(currencyFor('FR')).toBe('EUR');
    expect(currencyFor('PT')).toBe('EUR');
    expect(currencyFor('GB')).toBe('GBP');
    expect(currencyFor('CM')).toBe('XAF');
    expect(currencyFor('GA')).toBe('XAF');
    expect(['US', 'NG', 'IN', 'JP', 'BR', 'SN'].map(currencyFor)).toEqual(['USD', 'NGN', 'INR', 'JPY', 'BRL', 'XOF']);
    // Nearly every country can be shown in its own money.
    expect(COUNTRIES.filter((c) => currencyFor(c) !== ownCurrency(c)).length).toBeLessThan(12);
  });
  it('falls back to the base currency when the own currency has no rate', () => {
    // North Korea's won has no market rate.
    expect(ownCurrency('KP')).toBe('KPW');
    expect(currencyFor('KP')).toBe('EUR');
    expect(currencyFor('ZZ')).toBe('EUR');
  });
  it('offers every current country and none that were retired', () => {
    expect(COUNTRIES.length).toBeGreaterThan(240);
    expect(COUNTRIES).toContain('CM');
    expect(COUNTRIES).not.toContain('AN');
  });
  it('converts catalogue prices and rounds to each currency step', () => {
    expect(convertPrice(120, 'EUR')).toBe(120);
    expect(convertPrice(120, 'XAF')).toBe(78_700);
    expect(convertPrice(120, 'JPY') % 10).toBe(0);
  });
  it('rounds without moving a price by more than a few per cent, in any currency', () => {
    for (const country of COUNTRIES) {
      const currency = currencyFor(country);
      for (const amount of [2, 6, 15, 55, 120, 690]) {
        const shown = convertPrice(amount, currency);
        expect(shown, `${amount} EUR in ${currency}`).toBeGreaterThan(0);
        expect(Math.abs(shown / convertAmount(amount, currency) - 1), `${amount} EUR in ${currency}`).toBeLessThan(0.04);
      }
    }
  });
  it('converts order amounts exactly', () => {
    expect(convertAmount(100, 'BAM')).toBeCloseTo(195.583);
    expect(convertAmount(100, 'XAF')).toBeCloseTo(65_595.7);
  });
  it('writes XAF as its code, others as their symbol', () => {
    expect(currencyDisplay('XAF')).toBe('code');
    expect(currencyDisplay('EUR')).toBe('symbol');
    expect(currencyDisplay('GBP')).toBe('symbol');
  });
});
