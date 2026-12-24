// What the shop's staff do with its products: set a price, take one off sale
// and put it back. It is in force at once. The API decides and keeps it
// (infra/functions/catalogue.py); this has what the page says about it, by the
// limits in src/data/catalogue.json.
import rulesJson from '@/data/catalogue.json';
import { BASE_CURRENCY, convertPrice, currencyFor, priceStep, type Currency } from '@/lib/market';
import type { Searchable } from '@/lib/search';

export interface ProductChange {
  at: string;
  by: string;
  /** "confirm": they said the price is right as it is. */
  what: 'price' | 'confirm' | 'hide' | 'show';
  was?: number;
  now?: number;
}
/** A product as the shop has it now. */
export interface ShopProduct {
  id: string;
  price: number;
  hidden?: boolean;
  /** Someone set or confirmed its price. */
  priced?: boolean;
  /** Newest first. */
  changes: ProductChange[];
}
/** `was` is the price they were looking at: it is refused when that is no longer the price. */
export type ProductAction = { do: 'price'; id: string; price: number; was: number } | { do: 'hide' | 'show'; id: string };

/** What the page was built with about a product: the rest of it, which does not change here. */
export interface ProductFacts extends Searchable {
  image: string;
  /** The price in the shop's files is a stand-in. */
  placeholder?: boolean;
}

export const rules: { maxPrice: number; historySize: number; askBelow: number; askAbove: number; steps: number[]; compareFrom: number; abroad: string[] } = rulesJson;

/** The price in what was typed, however its thousands are set apart; undefined when it is not a whole amount within the limits. */
export function readPrice(typed: string): number | undefined {
  const digits = typed.trim().replace(/(?<=\d)[\s.,'’](?=\d{3}(?!\d))/g, '');
  const value = /^\d{1,12}$/.test(digits) ? Number(digits) : 0;
  return value >= 1 && value <= rules.maxPrice ? value : undefined;
}
/** So far from the price now that it may be a slip of the finger. */
export const surprising = (was: number, now: number) => now < was * rules.askBelow || now > was * rules.askAbove;

/** A price some percent away, on a figure that prices in this currency end on; undefined when that leaves it as it is. */
export function moved(price: number, percent: number): number | undefined {
  const value = price * (1 + percent / 100);
  const step = Math.max(1, priceStep(value, BASE_CURRENCY));
  const now = Math.min(rules.maxPrice, Math.max(1, Math.round(value / step) * step));
  return now === price ? undefined : now;
}

/** How many of the other prices are lower; nothing when there are too few to compare with. */
export function standing(price: number, others: number[]) {
  return others.length < rules.compareFrom ? undefined : { below: others.filter((p) => p < price).length, of: others.length };
}

/** What customers elsewhere see, one line for each currency. */
export function abroad(price: number): { country: string; currency: Currency; price: number }[] {
  const seen = new Set<string>([BASE_CURRENCY]);
  return rules.abroad.flatMap((country) => {
    const currency = currencyFor(country);
    if (seen.has(currency)) return [];
    seen.add(currency);
    return [{ country, currency, price: convertPrice(price, currency) }];
  });
}

/** The lists of the page, in order. The first has everything. */
export const productLists = ['all', 'check', 'hidden'] as const;
export type ProductList = (typeof productLists)[number];
type Listed = Pick<ProductFacts, 'placeholder'> & Pick<ShopProduct, 'priced' | 'hidden'>;
/** Its price came with the shop's files, and nobody has said yet that it is right. */
export const toCheck = (p: Listed) => !!p.placeholder && !p.priced;
export const inList = (p: Listed, list: ProductList) => list === 'all' || (list === 'check' ? toCheck(p) : !!p.hidden);
