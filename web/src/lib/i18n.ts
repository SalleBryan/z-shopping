// The languages we have are in src/data/locales.json, with UI text in
// src/i18n/<locale>.json; each shop picks the ones it offers, and its default,
// in its shop.json. Adding a language means one entry and one file: nothing
// here changes.
// This module runs both at build time and in the browser islands.
import { convertAmount, convertPrice, currencyDisplay, isFixed, pageCurrency } from '@/lib/market';
import locales from '@/data/locales.json';
import { shop } from '@/lib/shop';

export type Locale = string;
/** A string that is the same in every language, or one string per language. */
export type Localized = string | Record<Locale, string>;
type Messages = Record<string, string>;

const files = import.meta.glob<Messages>('../i18n/*.json', { eager: true, import: 'default' });
export const MESSAGES: Record<Locale, Messages> = Object.fromEntries(
  Object.entries(files).map(([path, messages]) => [path.split('/').pop()!.replace('.json', ''), messages]),
);

export const LOCALES: { id: Locale; label: string; intl: string }[] = shop.locales.map((l) => ({
  ...l,
  label: locales.find((x) => x.id === l.id)?.label ?? l.id,
}));
export const DEFAULT_LOCALE: Locale = LOCALES[0]!.id;
export const isLocale = (value: unknown): value is Locale => LOCALES.some((l) => l.id === value);
export const LOCALE_STORAGE_KEY = 'shop:locale';

/** Pick the right language from a localised value, falling back to the default language. */
export function pick(value: Localized | undefined, locale: Locale): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  return value[locale] ?? value[DEFAULT_LOCALE] ?? Object.values(value)[0] ?? '';
}

export function createI18n(requested: Locale) {
  const locale = isLocale(requested) ? requested : DEFAULT_LOCALE;
  const intl = LOCALES.find((l) => l.id === locale)!.intl;
  const messages = MESSAGES[locale] ?? {};
  const fallback = MESSAGES[DEFAULT_LOCALE] ?? {};
  const plural = new Intl.PluralRules(intl);
  const money = (currency: string, digits: number) =>
    new Intl.NumberFormat(intl, {
      style: 'currency',
      currency,
      currencyDisplay: currencyDisplay(currency),
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  // Every amount follows the shopper's market: catalogue prices round to the
  // currency's step, order amounts convert exactly. So does what a bag comes
  // to, where the rate is fixed: it is the very amount to pay.
  const shown = pageCurrency();
  const whole = money(shop.currency, 0);
  const exact = money(shop.currency, 2);
  const shownWhole = money(shown, 0);
  const shownExact = new Intl.NumberFormat(intl, { style: 'currency', currency: shown, currencyDisplay: currencyDisplay(shown) });
  const shownCompact = new Intl.NumberFormat(intl, { style: 'currency', currency: shown, currencyDisplay: currencyDisplay(shown), notation: 'compact', maximumFractionDigits: 1 });
  const charged = (amount: number) => (Number.isInteger(amount) ? whole : exact).format(amount);
  const price = (amount: number) => {
    if (shown === shop.currency) return charged(amount);
    const value = convertPrice(amount, shown);
    return (Number.isInteger(value) ? shownWhole : shownExact).format(value);
  };
  const cents = (amount: number) => {
    const value = convertAmount(amount / 100, shown);
    return Number.isInteger(value) ? shownWhole.format(value) : shownExact.format(value);
  };
  const lookup = (key: string) => messages[key] ?? fallback[key];

  /**
   * Translate a key. `{name}` placeholders are filled from vars, and `{shop}`
   * always with the shop's name; a numeric `count` picks the plural form.
   */
  function t(key: string, vars: Record<string, string | number> = {}): string {
    const form = typeof vars.count === 'number' ? lookup(`${key}.${plural.select(vars.count)}`) : undefined;
    const text = form ?? lookup(key) ?? lookup(`${key}.other`) ?? key;
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? (name === 'shop' ? shop.name : `{${name}}`)));
  }

  return {
    locale,
    intl,
    t,
    has: (key: string) => lookup(key) !== undefined,
    l: (value: Localized | undefined) => pick(value, locale),
    /** Same path in this language; `path` starts with "/". */
    href: (path = '/') => `/${locale}${path}`,
    /** Whole currency units, as the catalogue stores prices. */
    price,
    /** What a bag, its delivery or its reduction comes to, in whole units like prices: the same from the bag to the payment. */
    sum: (amount: number) => (shown !== shop.currency && isFixed(shown) ? cents(Math.round(amount * 100)) : price(amount)),
    /** The same in the shop's own currency, when prices are shown in another: what is really charged. */
    charged: (amount: number) => (shown === shop.currency ? undefined : charged(amount)),
    /** The currency catalogue prices are shown in on this page. */
    currency: shown,
    /** Cents of the base currency, as the order API stores totals, shown in the page's currency. */
    cents,
    /** An amount exactly as it is asked for, in the currency it is asked in. */
    money: (amount: string, currency: string) => money(currency, /\.\d*[1-9]/.test(amount) ? 2 : 0).format(Number(amount)),
    /** Like cents, but short (XAF 115K, €1.2K), for chart labels where space is tight. */
    centsShort: (amount: number) => shownCompact.format(convertAmount(amount / 100, shown)),
    date: (iso: string, withTime = false) =>
      new Intl.DateTimeFormat(intl, { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) }).format(new Date(iso)),
    /** How long ago, or until when: "2 days ago". */
    ago: (iso: string) => {
      const mins = Math.round((Date.parse(iso) - Date.now()) / 60_000);
      const relative = new Intl.RelativeTimeFormat(intl, { numeric: 'auto' });
      if (Math.abs(mins) < 60) return relative.format(mins, 'minute');
      return Math.abs(mins) < 1440 ? relative.format(Math.round(mins / 60), 'hour') : relative.format(Math.round(mins / 1440), 'day');
    },
    /** Letter and number sizes stay as they are; word sizes such as "one-size" are translated. */
    size: (id: string) => lookup(`size.${id}`) ?? id,
    /** The same, said in full: "Size M", but just "One size". */
    sizeLabel: (id: string) => lookup(`size.${id}`) ?? t('cart.size', { size: id }),
    /** What a currency is called: "euro". */
    currencyName: (code: string) => new Intl.DisplayNames([intl], { type: 'currency' }).of(code) ?? code,
    country: (code: string) => new Intl.DisplayNames([intl], { type: 'region' }).of(code) ?? code,
  };
}

export type I18n = ReturnType<typeof createI18n>;

/** Swap the language prefix of a path, keeping the rest. */
export function switchLocalePath(pathname: string, to: Locale): string {
  const parts = pathname.split('/');
  if (isLocale(parts[1])) parts[1] = to;
  else parts.splice(1, 0, to);
  return parts.join('/') || `/${to}/`;
}
