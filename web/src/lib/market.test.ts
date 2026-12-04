import { describe, expect, it } from 'vitest';
import { COUNTRIES, convertAmount, convertPrice, currencyDisplay, currencyFor, ownCurrency } from '@/lib/market';

describe('market', () => {
  it('shows a country in its own currency when there is a rate for it', () => {
    expect(currencyFor('FR')).toBe('EUR');
    expect(currencyFor('PT')).toBe('EUR');
    expect(currencyFor('GB')).toBe('GBP');
    expect(currencyFor('CM')).toBe('XAF');
    expect(currencyFor('GA')).toBe('XAF');
  });
  it('falls back to the base currency when the own currency has no rate', () => {
    expect(ownCurrency('US')).toBe('USD');
    expect(currencyFor('US')).toBe('EUR');
    expect(currencyFor('ZZ')).toBe('EUR');
  });
  it('offers every current country and none that were retired', () => {
    expect(COUNTRIES.length).toBeGreaterThan(240);
    expect(COUNTRIES).toContain('CM');
    expect(COUNTRIES).not.toContain('AN');
  });
  it('converts catalogue prices and rounds to each currency step', () => {
    expect(convertPrice(120, 'EUR')).toBe(120);
    expect(convertPrice(120, 'GBP')).toBe(102);
    expect(convertPrice(120, 'XAF')).toBe(78_700);
  });
  it('converts order amounts exactly', () => {
    expect(convertAmount(690, 'GBP')).toBeCloseTo(586.5);
    expect(convertAmount(100, 'XAF')).toBeCloseTo(65_595.7);
  });
  it('writes XAF as its code, others as their symbol', () => {
    expect(currencyDisplay('XAF')).toBe('code');
    expect(currencyDisplay('EUR')).toBe('symbol');
    expect(currencyDisplay('GBP')).toBe('symbol');
  });
});
