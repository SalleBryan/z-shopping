// Sending pieces of a delivered order back: until when, who pays, and how much
// comes back. The shop's terms are its returns.json; the law where the shop is
// and where the order went (src/data/return-rights.json) can only make them
// kinder. The order API decides by the same rules
// (infra/functions/return_rules.py); returns.cases.json holds the examples
// both are tested with.
import type { HeldLine } from '@/lib/places';
import rights from '@/data/return-rights.json';
import stepsJson from '@/data/return-steps.json';
import type { Order, OrderLine } from '@/lib/account';
import { addWorkingDays, weekendOf } from '@/lib/delivery';
import type { Localized } from '@/lib/i18n';
import { variantKey } from '@/lib/inventory';
import { waysToPay, wholeOf } from '@/lib/payments';
import { partOff } from '@/lib/promos';
import { shop } from '@/lib/shop';
import returnsJson from '@shop/returns.json';

export type Outcome = 'refund' | 'exchange';
type Payer = 'customer' | 'shop';

/** A piece coming back. */
export interface ReturnItem {
  productId: string;
  size: string;
  color: string;
  quantity: number;
  /** One of the reasons in return-steps.json. */
  reason: string;
  /** What to have instead, for an exchange. */
  to?: { color: string; size: string };
}
export interface NewReturn {
  outcome: Outcome;
  items: ReturnItem[];
  /** What is wrong, in the customer's words. */
  note?: string;
}
/** A return as the API keeps it, on its order. */
export interface OrderReturn extends NewReturn {
  id: string;
  /** One of the steps in return-steps.json. */
  status: string;
  /** Who pays for the way back. */
  sendBack: Payer;
  /** What comes back: in the shop's currency, and in the money it was paid in. */
  refund?: { cents: number; amount: string; currency: string };
  /** What is set aside to send instead. */
  held?: HeldLine[];
  /** Oldest first; `note` is what the shop had to say. */
  history: { status: string; at: string; note?: string }[];
}

export interface ReturnReason {
  id: string;
  label: Localized;
  /** The shop is at fault. */
  ours?: boolean;
  /** False for pieces that do not go back on sale. */
  resell?: boolean;
}
export interface ReturnStep {
  id: string;
  step: number;
  next: string[];
  icon: string;
  label: Localized;
  note: Localized;
}
export const returnReasons: ReturnReason[] = stepsJson.reasons;
export const returnSteps: ReturnStep[] = stepsJson.steps;
export const NOTE_LENGTH = stepsJson.noteLength;
export const reasonById = (id: string) => returnReasons.find((r) => r.id === id);
export const returnStep = (id: string) => returnSteps.find((s) => s.id === id);

export interface ShopReturns {
  days: number;
  refundDays: number;
  sendBack: Payer;
  outcomes: Outcome[];
}
export const shopReturns = returnsJson as ShopReturns;
/** The shop's terms an order was placed under; those of today for one from before they were kept. */
export const ownTerms = (order: Pick<Order, 'returnTerms'>): ShopReturns => order.returnTerms ?? shopReturns;

interface Period {
  days: number;
  working?: boolean;
}
interface Right extends Period {
  refund?: Period;
  sendBack: Payer;
  delivery?: boolean;
}
const rightOf = (country: string): Right | undefined => (rights.rules as Record<string, Right>)[(rights.countries as Record<string, string>)[country] ?? ''];

export interface ReturnTerms {
  /** How long to ask for it, from the day after it arrived. */
  within: Period;
  /** How long the money then takes, once the pieces are back. */
  refund: Period;
  /** Who pays for the way back when nothing was wrong. */
  sendBack: Payer;
  /** Whether delivery is given back when the whole order comes back. */
  delivery: boolean;
}

/** The last day of a period that starts the day after `from`. */
export const lastDay = (from: Date, { days, working }: Period, country: string): Date => {
  if (working) return addWorkingDays(from, days, weekendOf(country));
  const day = new Date(from);
  day.setDate(day.getDate() + days);
  return day;
};

/**
 * The terms for an order that goes to a country, counted from a day: which of
 * two periods is the longer can depend on it, since weekends may not count.
 */
export function returnTerms(country: string, from = new Date(), own: ShopReturns = shopReturns, home = shop.country): ReturnTerms {
  const laws = [...new Set([home, country])].flatMap((c) => rightOf(c) ?? []);
  const pick = (periods: Period[], better: (a: number, b: number) => boolean) =>
    periods.reduce((best, p) => (better(lastDay(from, p, country).getTime(), lastDay(from, best, country).getTime()) ? p : best));
  return {
    within: pick([{ days: own.days }, ...laws], (a, b) => a > b),
    refund: pick([{ days: own.refundDays }, ...laws.flatMap((r) => r.refund ?? [])], (a, b) => a < b),
    sendBack: own.sendBack === 'shop' || laws.some((r) => r.sendBack === 'shop') ? 'shop' : 'customer',
    delivery: laws.some((r) => r.delivery),
  };
}

const at = (history: { status: string; at: string }[] | undefined, status: string) => history?.findLast((h) => h.status === status)?.at;

export type ReturnWindow = { state: 'early' } | { state: 'open' | 'closed'; until: Date; terms: ReturnTerms };

/** Whether an order can be sent back now, and the last day it can. */
export function returnWindow(order: Pick<Order, 'status' | 'history' | 'shipping' | 'returnTerms'>, now = new Date()): ReturnWindow {
  const delivered = order.status === 'DELIVERED' && at(order.history, 'DELIVERED');
  if (!delivered) return { state: 'early' };
  const country = order.shipping?.address.country ?? shop.country;
  const from = new Date(delivered);
  const terms = returnTerms(country, from, ownTerms(order));
  const until = lastDay(from, terms.within, country);
  const end = new Date(until.getFullYear(), until.getMonth(), until.getDate() + 1);
  return { state: now < end ? 'open' : 'closed', until, terms };
}

/** The last day for the money to be given back, once the shop has the pieces. */
export function refundBy(order: Pick<Order, 'shipping' | 'returnTerms'>, ret: OrderReturn): Date | undefined {
  const received = ret.outcome === 'refund' && at(ret.history, 'RECEIVED');
  if (!received) return;
  const country = order.shipping?.address.country ?? shop.country;
  const from = new Date(received);
  return lastDay(from, returnTerms(country, from, ownTerms(order)).refund, country);
}

/** The order's pieces without those whose money was given back. */
export function kept(order: Pick<Order, 'items' | 'returns'>): OrderLine[] {
  const back = new Map<string, number>();
  for (const i of (order.returns ?? []).filter((r) => r.status === 'REFUNDED').flatMap((r) => r.items)) back.set(keyOf(i), (back.get(keyOf(i)) ?? 0) + i.quantity);
  return order.items.flatMap((line) => {
    const gone = Math.min(line.quantity, back.get(keyOf(line)) ?? 0);
    back.set(keyOf(line), (back.get(keyOf(line)) ?? 0) - gone);
    return gone < line.quantity ? [{ ...line, quantity: line.quantity - gone }] : [];
  });
}

/** Returns that went through or still may; the pieces of the others can be asked for again. */
export const standing = (order: Pick<Order, 'returns'>): OrderReturn[] => (order.returns ?? []).filter((r) => (returnStep(r.status)?.step ?? 0) >= 0);

const keyOf = (i: { productId: string; color: string; size: string }) => `${i.productId}|${variantKey(i.color, i.size)}`;

/** The order's pieces with how many of each can still come back. */
export function returnable(order: Order): { line: OrderLine; left: number }[] {
  const lines = new Map<string, { line: OrderLine; left: number }>();
  for (const line of order.items) {
    const known = lines.get(keyOf(line));
    if (known) known.left += line.quantity;
    else lines.set(keyOf(line), { line, left: line.quantity });
  }
  for (const item of standing(order).flatMap((r) => r.items)) {
    const known = lines.get(keyOf(item));
    if (known) known.left -= item.quantity;
  }
  return [...lines.values()];
}

export const oursToPay = (items: { reason: string }[]) => items.some((i) => reasonById(i.reason)?.ours);

/**
 * What comes back for these pieces: what was paid for them, and what delivery
 * cost once everything in the order has come back for its money, where the law
 * says so or the shop is at fault for all of it.
 */
export function refundOf(order: Order, items: ReturnItem[]): { cents: number; delivery: number; amount: string; currency: string } {
  const lines = returnable(order);
  const refunds = standing(order).filter((r) => r.outcome === 'refund');
  // Each piece comes back for what was paid for it, less its part of what a promo code took off.
  const price = (i: ReturnItem) => {
    const line = lines.find((x) => keyOf(x.line) === keyOf(i))?.line;
    const gone = refunds.flatMap((r) => r.items).filter((x) => keyOf(x) === keyOf(i)).reduce((n, x) => n + x.quantity, 0);
    return line ? line.unitPriceCents * i.quantity - partOff(line.offCents ?? 0, line.quantity, gone, i.quantity) : 0;
  };
  const back = [...refunds.flatMap((r) => r.items), ...items];
  const count = (list: { quantity: number }[]) => list.reduce((n, i) => n + i.quantity, 0);
  const country = order.shipping?.address.country ?? shop.country;
  const whole = count(back) === count(order.items) && (returnTerms(country).delivery || back.every((i) => reasonById(i.reason)?.ours));
  const delivery = whole ? (order.shippingCents ?? 0) : 0;
  const cents = items.reduce((n, i) => n + price(i), 0) + delivery;
  return { cents, delivery, ...inMoneyPaid(order, cents, refunds) };
}

/** The same sum in the money the order was paid in: never more than was paid, and all that is left of it with the last pieces. */
function inMoneyPaid(order: Order, cents: number, refunds: OrderReturn[]): { amount: string; currency: string } {
  const { payment } = order;
  const plain = { currency: order.currency, amount: cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2) };
  if (!payment) return plain;
  const receiver = order.shipping?.address.country ?? shop.country;
  // In the money it was paid in, whatever the shop takes today and wherever.
  const same = [{ id: payment.method, provider: payment.provider }];
  const worth = (n: number) => waysToPay({ payer: payment.country ?? receiver, receiver, cents: n }, same, order.currency).find((w) => w.currency === payment.currency);
  const way = worth(cents) ?? plain;
  const paid = wholeOf(payment) ?? worth(order.totalCents)?.amount ?? payment.amount;
  const decimals = Math.max(...[paid, way.amount].map((a) => a.split('.')[1]?.length ?? 0));
  const left = refunds.reduce((n, r) => n - Number(r.refund?.amount ?? 0), Number(paid));
  const last = refunds.reduce((n, r) => n - (r.refund?.cents ?? 0), order.totalCents - cents) <= 0;
  return { currency: way.currency, amount: last || Number(way.amount) > left ? left.toFixed(decimals) : way.amount };
}

/** What was given back so far, in the shop's currency. */
export const refundedCents = (order: Pick<Order, 'returns'>): number => (order.returns ?? []).reduce((n, r) => n + (r.status === 'REFUNDED' ? (r.refund?.cents ?? 0) : 0), 0);
