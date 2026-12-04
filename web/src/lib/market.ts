// Market: the shopper's country decides the currency catalogue prices are
// shown in (src/data/markets.json). The country comes from, in order, the
// account, a choice the shopper made, or the browser's time zone and
// languages; no location service is asked. BaseLayout's head script settles
// it before first paint and writes data-country and data-currency on <html>.
import countryToCurrency from 'country-to-currency';
import markets from '@/data/markets.json';

export type Currency = keyof typeof markets.currencies;
export const BASE_CURRENCY = markets.base as Currency;
export const COUNTRY_KEY = 'z-shopping:country';
const OVERRIDES = markets.countries as Record<string, string>;
const isCurrency = (c: string | undefined): c is Currency => !!c && c in markets.currencies;

/**
 * Every country a shopper can pick (ISO 3166-1, from country-to-currency),
 * leaving out codes that no longer name a country.
 */
export const COUNTRIES: string[] = Object.keys(countryToCurrency).filter((code) => !markets.retired.includes(code));

/**
 * The currency a country's prices are shown in: its own currency when
 * markets.json has a rate for it, otherwise the base currency until one is added.
 */
export const currencyFor = (country: string): Currency => {
  const own = OVERRIDES[country] ?? (countryToCurrency as Record<string, string>)[country];
  return isCurrency(own) ? own : BASE_CURRENCY;
};

/** The country's own currency (ISO 4217), whether or not prices can be shown in it yet. */
export const ownCurrency = (country: string): string => OVERRIDES[country] ?? (countryToCurrency as Record<string, string>)[country] ?? BASE_CURRENCY;

/** Countries whose shown currency is not the base one, for the head script. */
export const nonBaseCountries = (): Record<string, Currency> =>
  Object.fromEntries(COUNTRIES.map((c) => [c, currencyFor(c)] as const).filter(([, cur]) => cur !== BASE_CURRENCY));

/** How a currency is written: its symbol (€, £) or, where markets.json says so, its ISO code (XAF). */
export const currencyDisplay = (currency: string): 'symbol' | 'code' =>
  (markets.currencies as Record<string, { display?: string }>)[currency]?.display === 'code' ? 'code' : 'symbol';

/** An amount in base-currency units in another currency, unrounded (order totals). */
export function convertAmount(amount: number, currency: Currency): number {
  return currency === BASE_CURRENCY ? amount : amount * (markets.currencies[currency]?.rate ?? 1);
}

/** A catalogue price (whole base-currency units) in another currency, rounded to that currency's step (e.g. 100 FCFA). */
export function convertPrice(amount: number, currency: Currency): number {
  if (currency === BASE_CURRENCY) return amount;
  const { rate, step } = markets.currencies[currency] ?? { rate: 1, step: 1 };
  return Math.round((amount * rate) / step) * step;
}

/** The currency this page shows prices in (base currency on the server). */
export function pageCurrency(): Currency {
  if (typeof document === 'undefined') return BASE_CURRENCY;
  const c = document.documentElement.dataset.currency;
  return isCurrency(c) ? c : BASE_CURRENCY;
}

export function pageCountry(): string {
  if (typeof document === 'undefined') return markets.fallback;
  return document.documentElement.dataset.country ?? markets.fallback;
}

/** Remember a country (chosen, or from the account) and reload so every price follows. */
export function setCountry(country: string, reload = true) {
  if (!COUNTRIES.includes(country)) return;
  try {
    if (localStorage.getItem(COUNTRY_KEY) === country) return;
    localStorage.setItem(COUNTRY_KEY, country);
  } catch {
    return;
  }
  if (reload && pageCountry() !== country) location.reload();
}
