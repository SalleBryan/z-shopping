// Promo codes: what one takes off, when it can be used, and asking about it.
// The API decides (infra/functions/promo_rules.py and promos.py); the pages
// show the same by the same limits (src/data/promos.json), and
// promos.cases.json holds the examples both are tested with.
import rules from '@/data/promos.json';
import { AccountError } from '@/lib/account';
import { callApi } from '@/lib/api';
import { backend, backendMode } from '@/lib/backend';
import type { I18n } from '@/lib/i18n';
import { hasFeature } from '@/lib/plan';

export type Gives = 'percent' | 'amount' | 'delivery';
export type PromoFor = 'all' | 'once' | 'new';
/** What a shopper is told of a code; amounts are in whole units of the shop's currency. */
export interface Promo {
  code: string;
  gives: Gives;
  /** The percentage, or the amount; nothing for delivery. */
  value?: number;
  /** What the pieces cost at least, before it is taken off. */
  atLeast?: number;
  who: PromoFor;
  /** Its last day, which counts whole. */
  ends?: string;
}
export interface PromoChange {
  at: string;
  by: string;
  what: 'make' | 'edit' | 'stop' | 'start';
}
/** A code as the shop's own pages have it, with what it did so far. */
export interface ShopPromo extends Promo {
  starts?: string;
  /** How many orders can use it. */
  most?: number;
  stopped?: boolean;
  rev: string;
  used: number;
  /** What it took off those orders, and what their pieces brought. */
  off: number;
  sold: number;
  /** Newest first. */
  changes: PromoChange[];
}
export type PromoTerms = Pick<ShopPromo, 'code' | 'gives' | 'value' | 'atLeast' | 'who' | 'starts' | 'ends' | 'most'>;
export type PromoAction = ({ do: 'make' } & PromoTerms) | ({ do: 'edit'; rev: string } & PromoTerms) | { do: 'stop' | 'start' | 'delete'; code: string };
export interface ShopPromos {
  promos: ShopPromo[];
  /** The day it is where the shop is. */
  today: string;
}
/** What an order keeps of the code it used. */
export interface UsedPromo {
  code: string;
  gives: Gives;
  cents: number;
}

export const limits = rules;
export const promosOn = hasFeature('promos');

/** A code as it is kept, however it was typed: capitals and digits, without accents, spaces or dashes. */
export function cleanCode(typed: string): string | undefined {
  const code = typed.normalize('NFD').replace(/\p{M}/gu, '').replace(/[\s_-]/g, '').toUpperCase();
  return /^[A-Z0-9]+$/.test(code) && code.length >= rules.code.min && code.length <= rules.code.max ? code : undefined;
}
/** What it takes off pieces that cost `items` with this delivery; all of it in cents, in whole units. */
export function worth({ gives, value = 0 }: { gives: string; value?: number }, items: number, delivery: number): number {
  if (gives === 'delivery') return delivery;
  const off = gives === 'percent' ? Math.floor((items * value + 5000) / 10_000) * 100 : value;
  return Math.min(off, Math.floor((items * rules.mostOff) / 10_000) * 100);
}
/** The same for a code as the API gives it. */
export const takenOff = (promo: Pick<Promo, 'gives' | 'value'>, items: number, delivery: number) => worth(promo.gives === 'amount' ? { gives: 'amount', value: promo.value! * 100 } : promo, items, delivery);
/** Which part of it belongs to each line of the order. */
export function shares(totals: number[], off: number): number[] {
  const all = totals.reduce((n, x) => n + x, 0);
  let done = 0;
  let given = 0;
  return totals.map((total) => {
    done += total;
    const upTo = off && Math.floor((off * done) / all / 100) * 100;
    return [upTo - given, (given = upTo)][0]!;
  });
}
/** How much of a line's discount goes with `back` of its pieces, when `gone` of them went back before. */
export const partOff = (off: number, of: number, gone: number, back: number) => Math.floor((off * (gone + back)) / of / 100) * 100 - Math.floor((off * gone) / of / 100) * 100;

type Dated = Partial<Pick<ShopPromo, 'starts' | 'ends' | 'most' | 'used' | 'stopped'>>;
/** Why a code can no longer be used, if so. */
export const overBecause = ({ stopped, ends, most, used = 0 }: Dated, today: string) => (stopped ? 'stopped' : ends && ends < today ? 'ended' : most && used >= most ? 'used' : undefined);
export const promoState = (promo: Dated, today: string) => (overBecause(promo, today) ? 'over' : promo.starts && promo.starts > today ? 'soon' : 'on');

/** Days are written as 2026-12-31, and have no time of day to go wrong with. */
export const dayAfter = (day: string, days: number) => new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);
export const dayText = (intl: string, day: string, how: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }) => new Intl.DateTimeFormat(intl, { ...how, timeZone: 'UTC' }).format(new Date(day));

const percent = (intl: string, value: number) => new Intl.NumberFormat(intl, { style: 'percent' }).format(value / 100);
/** "10%", "€10" or "Free delivery". */
export const givesText = ({ gives, value }: Pick<Promo, 'gives' | 'value'>, { intl, t }: Pick<I18n, 'intl' | 't'>, cost: (units: number) => string) =>
  gives === 'delivery' ? t('promo.freeDelivery') : t('promo.off', { what: gives === 'percent' ? percent(intl, value!) : cost(value!) });

/** A code that was typed: what it gives, or an error that says why it cannot be used. */
export async function askPromo(typed: string): Promise<Promo> {
  const code = cleanCode(typed);
  if (!code || backendMode === 'off') throw new AccountError('promo.error.unknown');
  if (backendMode === 'local') return (await import('@/lib/local-promos')).ask(code);
  return (await callApi<{ promo: Promo }>(`${backend.apiUrl}/promo`, null, { method: 'POST', body: JSON.stringify({ code }) })).promo;
}
/** Why it cannot be used, in words. */
export const promoProblem = (e: unknown, { t, intl, price }: Pick<I18n, 't' | 'intl' | 'price'>) =>
  e instanceof AccountError ? t(e.key, { date: e.promo?.starts ? dayText(intl, e.promo.starts) : '', amount: price(e.promo?.promo?.atLeast ?? 0) }) : t('auth.error.generic');
/** A link that opens the shop with the code in the bag. */
export const promoLink = (origin: string, locale: string, code: string) => `${origin}/${locale}/?promo=${code}`;
