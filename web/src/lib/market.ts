// Market: the shopper's country decides the currency catalogue prices are
// shown in (src/data/markets.json). The country comes from, in order, the
// account, a choice the shopper made, or the browser's time zone and
// languages; no location service is asked. BaseLayout's head script settles
// it before first paint and writes data-country and data-currency on <html>.
import countryToCurrency from 'country-to-currency';
import markets from '@/data/markets.json';
import { rates } from '@/data/rates.json';
import { shop } from '@/lib/shop';

export type Currency = keyof typeof rates;
/** What the shop's own prices are written in. */
export const BASE_CURRENCY = shop.currency as Currency;
export const COUNTRY_KEY = 'shop:country';
const OVERRIDES = markets.countries as Record<string, string>;
const isCurrency = (c: string | undefined): c is Currency => !!c && c in rates;

/**
 * Every country a shopper can pick (ISO 3166-1, from country-to-currency),
 * leaving out codes that no longer name a country.
 */
export const COUNTRIES: string[] = Object.keys(countryToCurrency).filter((code) => !markets.retired.includes(code));

/**
 * The currency a country's prices are shown in: its own currency when
 * there is a rate for it (src/data/rates.json), otherwise the base currency.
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
  markets.code.includes(currency) ? 'code' : 'symbol';

// rates.json holds each currency's rate against the euro, so going from the
// shop's currency to another passes through it.
const rateTo = (currency: Currency) => rates[currency] / rates[BASE_CURRENCY];

const decimals = (currency: Currency) => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits!;

/**
 * The round figure prices in a currency end on: a power of ten worth no more
 * than about 20 euro cents (100 in XAF, 10 in JPY), or one unit of a strong
 * currency. Smaller amounts keep more figures, so rounding never moves a price
 * by more than a few per cent.
 */
export function priceStep(value: number, currency: Currency): number {
  const least = 10 ** -decimals(currency);
  let step = Math.max(10 ** Math.floor(Math.log10(rates[currency] / 5)), 1);
  while (value < step * 20 && step > least) step /= 10;
  return Math.max(step, least);
}

/** An amount in base-currency units in another currency, unrounded (order totals). */
export function convertAmount(amount: number, currency: Currency): number {
  return currency === BASE_CURRENCY ? amount : amount * rateTo(currency);
}

/** A catalogue price (whole base-currency units) in another currency, rounded to a figure that currency's prices end on (e.g. 100 FCFA). */
export function convertPrice(amount: number, currency: Currency): number {
  if (currency === BASE_CURRENCY) return amount;
  const value = amount * rateTo(currency);
  const step = priceStep(value, currency);
  // Through a string, so 0.1 steps leave no 5.1000000000000005.
  return Number((Math.round(value / step) * step).toFixed(3));
}

/** The currency this page shows prices in (base currency on the server). */
export function pageCurrency(): Currency {
  if (typeof document === 'undefined') return BASE_CURRENCY;
  const c = document.documentElement.dataset.currency;
  return isCurrency(c) ? c : BASE_CURRENCY;
}

export function pageCountry(): string {
  if (typeof document === 'undefined') return shop.country;
  return document.documentElement.dataset.country ?? shop.country;
}

/** The country a new delivery address starts in: the shopper's own when the shop delivers there. */
export const deliveryCountry = (): string => [pageCountry(), shop.country].find((c) => shop.shipToCountries.includes(c)) ?? shop.shipToCountries[0]!;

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
