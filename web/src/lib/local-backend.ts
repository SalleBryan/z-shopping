// Local stand-in for Cognito and the order API, used only by `astro dev` when
// no PUBLIC_* backend settings are present. Everything stays in this
// browser's localStorage; the page shows a banner saying so. It follows the
// real API's rules (prices from the catalogue, never from the cart) so the
// screens behave the same against AWS.
import { AccountError, type Account, type AccountBackend, type Order, type OrderLine, type SignInResult } from '@/lib/account';
import { canCancel, cancelReasons, inView, matches, mayKeep, moneyIn, orderViews, PAGE_SIZE, type AdminBackend, type Beside, type OrderAction, type ShopOrder } from '@/lib/admin';
import { cancelWay } from '@/lib/cancel';
import { cleanAddress, isComplete, parsePhone, type Address } from '@/lib/address';
import { catalogue, offers } from '@/lib/local-catalogue';
import { enter, termsNow } from '@/lib/local-staff';
import { placeList } from '@/lib/local-places';
import { kept, MAIN, partsOf, placeOf, sellable, share, type HeldLine, type Need, type Row } from '@/lib/places';
import type { StockChange, Transfer } from '@/lib/stockroom';
import { shop } from '@/lib/shop';
import { needed } from '@/lib/staff';
import { deliveryEstimate, isLate } from '@/lib/delivery';
import { deliveryOptions } from '@/lib/delivery-areas';
import { orderNumber, orderStatuses } from '@/lib/site-data';
import { OFF_SALE, variantKey, variantStock, type Availability } from '@/lib/inventory';
import { guestKey, keepGuestOrder } from '@/stores/guest-orders';
import { $closed, noteOffers } from '@/stores/offers';
import { pageCountry } from '@/lib/market';
import { CourierError, courierProblems, type HandoverRequest, type Parcel } from '@/lib/courier';
import { choosePayment, depositIn, guestPayments, paymentMethod, shopPayments, waysToPay, type FirstPart, type OrderPayment, type PaymentAttempt, type PaymentChoice } from '@/lib/payments';
import { count as countPromo, use as usePromo } from '@/lib/local-promos';
import { planIncludes } from '@/lib/plan';
import type { CashDue } from '@/lib/summary';
import { oursToPay, reasonById, refundOf, returnable, returnStep, returnWindow, shopReturns, type NewReturn } from '@/lib/returns';

/** Every confirmation code in local preview. Shown on screen by the auth forms. */
export const LOCAL_CODE = '123456';
const KEY = 'shop:local-backend';
/** What the test payment page (src/dev/pay.astro) decided, by payment id. */
export const LOCAL_PAYMENTS = 'shop:local-payments';

/** Messages sent, for the dev server's page (src/dev/messages.astro). */
const MESSAGES = 'shop:local-messages';
/** What staff counted, by product, in place of the opening stock (src/lib/local-stock.ts). */
export const COUNTS_KEY = 'shop:local-stock';
export type Counts = Record<string, { base: Availability; at?: Record<string, Availability>; moves?: Transfer[]; rev?: string; changes: StockChange[] }>;
/** An order with where its pieces are, in a shop with several places. Its customer gets it without. */
export type LocalOrder = Order & { places?: string[] };
export const counts = (): Counts => JSON.parse(localStorage.getItem(COUNTS_KEY) ?? '{}') as Counts;

interface Store {
  users: Record<string, { hash: string; name: string; confirmed: boolean; address?: Account['address']; picture?: string; country?: string }>;
  orders: Record<string, LocalOrder[]>;
  signedIn: string | null;
  /** Pieces taken by orders, on top of the shop's opening stock; `product@place` for those of another place than the shop itself. */
  taken?: Record<string, Availability>;
  /** Codes tried on each courier's link, the last of them, and the links of orders that were cancelled. */
  tries?: Record<string, number>;
  lastTried?: Record<string, string>;
  cancelledLinks?: Record<string, string>;
  /** Who took which step of an order. */
  done?: Record<string, Beside['done']>;
  /** What couriers collected and still have, by order. */
  cash?: Record<string, CashDue>;
  /** Who carries what, by their link. */
  couriers?: Record<string, string>;
}

const load = (): Store => {
  try {
    return { users: {}, orders: {}, signedIn: null, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { users: {}, orders: {}, signedIn: null };
  }
};
/** Who an order is from: the account, and the phone number it is delivered with. */
function peopleOf(s: Store, order: Order) {
  const { phone } = order.shipping!.address;
  const user = Object.entries(s.orders).find(([, all]) => all.some((o) => o.orderId === order.orderId))?.[0];
  return [...new Set([...(user ? [user] : []), ...(phone ? [guestId(phone)] : [])])];
}
const save = (s: Store) => localStorage.setItem(KEY, JSON.stringify(s));
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

let opening: Promise<Record<string, Availability>> | undefined;
const takenAt = (id: string, place: string) => (place === MAIN ? id : `${id}@${place}`);
/** What each place has now, after giving back what was not paid in time. */
async function rowsNow(s: Store): Promise<Record<string, Row>> {
  // A failed request is asked again next time.
  opening ??= fetch('/__dev/stock.json').then((r) => r.json() as Promise<Record<string, Availability>>).catch((e) => ((opening = undefined), Promise.reject(e)));
  for (const order of Object.values(s.orders).flat()) {
    if (settle(order).status !== 'PENDING_PAYMENT' || !order.holdUntil || order.holdUntil > new Date().toISOString()) continue;
    if (order.payment?.attempts?.some((a) => a.state === 'processing')) continue;
    delete order.holdUntil;
    order.cancelledBecause = order.cancelAsked ? 'asked' : 'unpaid';
    advance(order, 'CANCELLED');
    take(s, order.held ?? order.items, -1);
    countPromo(order, peopleOf(s, order), -1);
  }
  save(s);
  const less = (id: string, place: string, base: Availability) => Object.fromEntries(Object.entries(base).map(([v, n]) => [v, n! - (s.taken?.[takenAt(id, place)]?.[v] ?? 0)]));
  const counted: Record<string, { base: Availability; at?: Record<string, Availability> }> = { ...Object.fromEntries(Object.entries(await opening).map(([id, base]) => [id, { base }])), ...counts() };
  return Object.fromEntries(
    Object.entries(counted).map(([id, { base, at }]) => [id, { left: less(id, MAIN, base), ...(at ? { at: Object.fromEntries(Object.entries(at).map(([place, x]) => [place, less(id, place, x)])) } : {}) }]),
  );
}
/** Follows infra/functions/stock.py: what customers can buy. */
async function stockNow(s: Store): Promise<Record<string, Availability>> {
  const places = placeList();
  return Object.fromEntries(Object.entries(await rowsNow(s)).map(([id, row]) => [id, sellable(row, places)]));
}
function take(s: Store, items: { productId: string; color: string; size: string; quantity: number; place?: string }[], sign = 1) {
  s.taken ??= {};
  for (const i of items) {
    const of = (s.taken[takenAt(i.productId, placeOf(i))] ??= {});
    const v = variantKey(i.color, i.size);
    of[v] = (of[v] ?? 0) + sign * i.quantity;
  }
}
/** Takes these pieces and gives where from, in a shop with several places. */
async function reserve(s: Store, items: { productId: string; color: string; size: string; quantity: number }[]): Promise<Pick<LocalOrder, 'held' | 'places'>> {
  const places = placeList();
  if (places.length < 2) return take(s, items), {};
  const rows = await rowsNow(s);
  const need = new Map<string, Need>();
  for (const { productId, color, size, quantity } of items) {
    const v = variantKey(color, size);
    if (sellable(rows[productId], places)[v] === undefined) continue;
    const line = need.get(`${productId}|${v}`) ?? [productId, v, 0];
    line[2] += quantity;
    need.set(`${productId}|${v}`, line);
  }
  const held = share([...need.values()], rows, places).map(([place, productId, v, quantity]): HeldLine => {
    const [color, size] = v.split('|') as [string, string];
    return { productId, color, size, quantity, ...(place === MAIN ? {} : { place }) };
  });
  take(s, held);
  return { held, places: held.length ? [...new Set(held.map(placeOf))] : [places.find((p) => p.sends)!.id] };
}
export const rows = () => rowsNow(load());
/** What to keep for a product so that, less what orders took, these are what is there. */
export function baseOf(id: string, row: Row): { base: Availability; at?: Record<string, Availability> } {
  const { taken = {} } = load();
  const more = (place: string, left: Availability) => Object.fromEntries(Object.entries(left).map(([v, n]) => [v, n! + (taken[takenAt(id, place)]?.[v] ?? 0)]));
  return { base: more(MAIN, row.left), ...(Object.keys(row.at ?? {}).length ? { at: Object.fromEntries(Object.entries(row.at!).map(([place, left]) => [place, more(place, left)])) } : {}) };
}
export async function localAvailability(ids: string[]) {
  const all = await stockNow(load());
  const products = offers(ids);
  return { availability: Object.fromEntries(ids.map((id): [string, Availability] => [id, products[id]?.hidden ? OFF_SALE : (all[id] ?? {})])), products, closed: !!termsNow().suspended };
}
/** The platform stopped the shop from taking orders and payments (infra/functions/terms.py). */
function needOpen() {
  if (!termsNow().suspended) return;
  $closed.set(true);
  throw new AccountError('checkout.error.suspended');
}

/** Follows infra/functions/payments.py: asks the test page's answers, and moves the order on once one is paid. */
function settle(order: Order): Order {
  if (order.status !== 'PENDING_PAYMENT' || !order.payment?.attempts) return order;
  const said = JSON.parse(localStorage.getItem(LOCAL_PAYMENTS) ?? '{}') as Record<string, { state: PaymentAttempt['state']; reason?: string; at: number }>;
  order.payment.attempts = order.payment.attempts.map((a) => {
    const now = said[a.id];
    if (!now || a.state === 'failed') return a;
    // "Slowly" takes long enough for the page to be seen waiting.
    const state = now.state === 'processing' && Date.now() - now.at > 7000 ? 'paid' : now.state;
    return { ...a, state, ...(now.reason ? { reason: now.reason } : {}) };
  });
  const paid = order.payment.attempts.find((a) => a.state === 'paid');
  if (paid) {
    const { method, provider, country, currency, amount, rest } = paid;
    const way = { method, provider, ...(country ? { country } : {}), currency, amount };
    const { attempts } = order.payment;
    if (rest) {
      const { cents, ...due } = rest;
      order.payment = { ...due, first: { ...way, cents }, attempts };
      advance(order, 'CONFIRMED');
    } else {
      order.payment = { ...way, attempts };
      advance(order, 'PAID');
    }
  }
  return order;
}
function advance(order: Order, status: string) {
  order.status = status;
  delete order.holdUntil;
  order.history = [...(order.history ?? []), { status, at: new Date().toISOString() }];
  tell(order, status);
}

export interface LocalMessage {
  orderId: string;
  /** The new status, or "late". */
  about: string;
  at: string;
  channel: string;
  phone: string;
  locale?: string;
  /** What opens it, when it was placed without an account. */
  key?: string;
}
const sent = (): LocalMessage[] => JSON.parse(localStorage.getItem(MESSAGES) ?? '[]');
/** Follows infra/functions/messages.py: each once, and only to those who asked. */
function tell({ orderId, updates, locale, guest }: Order, about: string) {
  if (!updates || sent().some((m) => m.orderId === orderId && m.about === about)) return;
  localStorage.setItem(MESSAGES, JSON.stringify([...sent(), { orderId, about, at: new Date().toISOString(), ...updates, locale, ...(guest?.key ? { key: guest.key } : {}) }]));
}
export function localMessages(): LocalMessage[] {
  for (const order of localOrders()) if (isLate(deliveryEstimate(order, orderStatuses, order.shipping?.days, order.shipping?.address.country))) tell(order, 'late');
  return sent();
}
/** Moves an order back in time, past the last day promised. */
export function localMakeLate(orderId: string) {
  const s = load();
  const order = Object.values(s.orders).flat().find((o) => o.orderId === orderId);
  if (!order) return;
  const back = (at: string) => new Date(Date.parse(at) - (order.shipping?.days?.[1] ?? 0) * 2 * 86_400_000 - 4 * 86_400_000).toISOString();
  order.createdAt = back(order.createdAt);
  order.history = order.history?.map((h) => ({ ...h, at: back(h.at) }));
  save(s);
}
function choose(order: Order, choice: PaymentChoice | OrderPayment) {
  const { address, area } = order.shipping!;
  const payer = choice.country ?? (choice as OrderPayment).first?.country ?? address.country;
  const way = choosePayment(choice, waysToPay({ payer, receiver: address.country, area, cents: order.totalCents, delivery: order.shippingCents }, order.guest ? (guestPayments() ?? []) : shopPayments));
  if (!way) throw new AccountError('checkout.error.rejected');
  return way;
}
/** What `pnpm dispatch` does on AWS: the order leaves, with a link for the courier and a code for the shopper. */
export function localSendOut(orderId: string, name?: string): string {
  const s = load();
  const order = Object.values(s.orders).flat().find((o) => o.orderId === orderId);
  if (!order || !['PAID', 'CONFIRMED', 'PACKED', 'SHIPPED'].includes(order.status)) throw new Error('This order cannot be sent out.');
  const link = crypto.randomUUID();
  if (order.status !== 'SHIPPED') advance(order, 'SHIPPED');
  const code = crypto.getRandomValues(new Uint32Array(1))[0]! % 10 ** shop.handover.digits;
  order.handover = { link, code: String(code).padStart(shop.handover.digits, '0') };
  if (name) (s.couriers ??= {})[link] = name;
  save(s);
  return link;
}
/** Every order in this browser, for the dev server's send-out page. */
export const localOrders = (): Order[] => Object.values(load().orders).flat();
/** Follows infra/functions/cash.py: who has the cash of an order that was just delivered. */
function collected(s: Store, order: Order, since: string) {
  const { payment, tracking, handover } = order;
  if (!payment || payment.provider || !planIncludes(termsNow().plan, 'summary', shop.extras)) return;
  const who = tracking?.carrier ?? (handover && s.couriers?.[handover.link]);
  (s.cash ??= {})[order.orderId] = { orderId: order.orderId, customer: Object.keys(s.orders).find((id) => s.orders[id]!.includes(order))!, amount: payment.amount, currency: payment.currency, since, carrier: !!tracking, ...(who ? { who } : {}) };
}
/** Every order and what is owed, for the shop's summary. */
export const books = () => {
  const s = load();
  return { orders: Object.values(s.orders).flat(), cash: Object.values(s.cash ?? {}).sort((a, b) => a.since.localeCompare(b.since)) };
};
/** Follows infra/functions/handover.py. */
export async function localHandover({ token, code, problem }: HandoverRequest): Promise<Parcel> {
  await wait();
  const s = load();
  if (s.cancelledLinks?.[token]) throw new CourierError('cancelled');
  const order: LocalOrder | undefined = Object.values(s.orders).flat().find((o) => o.handover?.link === token);
  if (!order || !['SHIPPED', 'DELIVERED'].includes(order.status)) throw new CourierError('gone');
  const { handover, payment } = order;
  const due = payment && !paymentMethod(payment.method)?.online ? payment : undefined;
  if (code !== undefined && order.status === 'SHIPPED') {
    const tries = (s.tries ??= {});
    if ((tries[token] ?? 0) >= shop.handover.tries) throw new CourierError('locked', 0);
    // The same code again says nothing new: its first answer may have been lost on the way.
    if (s.lastTried?.[token] !== code) tries[token] = (tries[token] ?? 0) + 1;
    (s.lastTried ??= {})[token] = code;
    const left = shop.handover.tries - tries[token];
    if (code !== handover!.code) {
      if (!left) order.handover = { ...handover!, problem: { why: 'locked', at: new Date().toISOString() } };
      save(s);
      throw new CourierError(left ? 'wrong' : 'locked', left);
    }
    advance(order, 'DELIVERED');
    order.handover = { link: token, at: new Date().toISOString() };
    if (due) due.paidAt = order.handover.at;
    collected(s, order, order.handover.at!);
    save(s);
  }
  if (problem !== undefined && order.status === 'SHIPPED') {
    if (!courierProblems.some((p) => p.id === problem)) throw new CourierError('generic');
    order.handover = { ...order.handover!, problem: { why: problem, at: new Date().toISOString() } };
    save(s);
  }
  if (order.status === 'DELIVERED') return { orderId: order.orderId, status: order.status, deliveredAt: order.handover!.at! };
  return {
    orderId: order.orderId,
    status: 'SHIPPED',
    address: order.shipping!.address,
    items: order.items.map(({ unitPriceCents: _, offCents: __, ...item }) => item),
    triesLeft: Math.max(0, shop.handover.tries - (s.tries?.[token] ?? 0)),
    ...(due ? { collect: { amount: due.amount, currency: due.currency } } : {}),
    ...(order.places && order.held?.length ? { parts: partsOf(order).map(({ place, lines }) => ({ place, name: placeList().find((p) => p.id === place)?.name ?? '', items: lines.map(({ productId, color, size, quantity }) => ({ productId, color, size, quantity })) })) } : {}),
    ...(order.handover!.problem ? { problem: order.handover!.problem } : {}),
  };
}
/** Follows infra/functions/returns.py: a new return, with what it is to be exchanged for set aside. */
async function openReturn(s: Store, order: LocalOrder, { outcome, items, note }: NewReturn) {
  const within = returnWindow(order);
  const left = (i: NewReturn['items'][number]) => returnable(order).find(({ line: x }) => x.productId === i.productId && x.color === i.color && x.size === i.size)?.left ?? 0;
  if (within.state !== 'open' || items.some((i) => i.quantity > left(i))) throw new AccountError('return.error.changed');
  if (!items.length || items.some((i) => !reasonById(i.reason) || (outcome === 'exchange' && !i.to))) throw new AccountError('return.error.rejected');
  const swaps = items.flatMap((i) => (i.to ? [{ productId: i.productId, quantity: i.quantity, ...i.to }] : []));
  const stock = await stockNow(s);
  if (swaps.some((i) => (variantStock(stock[i.productId], i.color, i.size).left ?? Infinity) < i.quantity))
    throw new AccountError('return.error.stock', Object.fromEntries(swaps.map((i) => [i.productId, stock[i.productId] ?? {}])));
  const { held, places } = await reserve(s, swaps);
  if (held?.length) order.places = [...new Set([...(order.places ?? [MAIN]), ...places!])];
  const { cents, amount, currency } = refundOf(order, items);
  order.returns = [
    ...(order.returns ?? []),
    {
      id: String((order.returns?.length ?? 0) + 1),
      status: 'REQUESTED',
      outcome,
      items,
      ...(note ? { note } : {}),
      ...(held?.length ? { held } : {}),
      sendBack: oursToPay(items) ? 'shop' : within.terms.sendBack,
      ...(outcome === 'refund' ? { refund: { cents, amount, currency } } : {}),
      history: [{ status: 'REQUESTED', at: new Date().toISOString() }],
    },
  ];
}
function moveReturn(s: Store, order: LocalOrder, returnId: string, status: string, note?: string, resell = true, place = order.places?.[0]) {
  const ret = order.returns?.find((r) => r.id === returnId);
  if (!ret || !returnStep(ret.status)?.next.includes(status)) throw new AccountError('return.error.changed');
  const { step, next } = returnStep(status)!;
  if (step < 0) take(s, ret.held ?? ret.items.flatMap((i) => (i.to ? [{ productId: i.productId, quantity: i.quantity, ...i.to }] : [])), -1);
  else if (!next.length && resell) take(s, ret.items.filter((i) => reasonById(i.reason)?.resell !== false).map((i) => ({ ...i, place })), -1);
  ret.status = status;
  ret.history = [...ret.history, { status, at: new Date().toISOString(), ...(note ? { note } : {}) }];
}
/** What `pnpm returns` does on AWS, for the dev server's page (src/dev/returns.astro). */
export function localMoveReturn(orderId: string, returnId: string, status: string, note?: string) {
  const s = load();
  const order = Object.values(s.orders).flat().find((o) => o.orderId === orderId);
  if (order) moveReturn(s, order, returnId, status, note);
  save(s);
}
export const wait = () => new Promise((r) => setTimeout(r, 350));

export async function hash(email: string, password: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${email}\n${password}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Same rule as the Cognito pool: 12+ characters with upper, lower and a digit.
export const strong = (p: string) => p.length >= 12 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

function me(s: Store): string {
  if (!s.signedIn) throw new AccountError('auth.error.signed-out');
  return s.signedIn;
}

/** Follows infra/functions/guest.py: who a phone number is, and the key that opens less. */
export const guestId = (phone: string) => `guest#${phone}`;
const foundKey = (key: string) => [...key].reverse().join('');
export const newGuestKey = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '').slice(0, 28);
const MONEY = ['itemsCents', 'shippingCents', 'totalCents', 'promo', 'payment'] as const;
/** An order as whoever opened it may see it: its number and phone alone never give the courier's code. */
function shown(order: Order): Order {
  if (!order.guest?.key || guestKey(order.orderId) === order.guest.key) return order;
  const { updates: _, returns: __, handover, shipping, ...left } = order;
  const rest: Omit<Order, 'totalCents'> & { totalCents?: number } = left;
  if (order.history?.some((h) => h.status === 'SHIPPED')) {
    // Whoever carried it knows its number and phone by then, not what it cost.
    for (const key of MONEY) delete rest[key];
    rest.items = rest.items.map(({ unitPriceCents: _, offCents: __, ...item }) => item as OrderLine);
  }
  // Of the address the country alone, which decides the ways to pay.
  return { ...(rest as Order), ...(shipping ? { shipping: { ...shipping, address: { country: shipping.address.country } as Address } } : {}), guest: { key: foundKey(order.guest.key), found: true }, ...(handover ? { handover: { ...handover, code: undefined } } : {}) };
}
function mine(s: Store, orderId: string): LocalOrder | undefined {
  const key = guestKey(orderId);
  if (!key) return (s.orders[me(s)] ?? []).find((o) => o.orderId === orderId);
  const order = Object.values(s.orders).flat().find((o) => o.orderId === orderId);
  return order?.guest?.key && [order.guest.key, foundKey(order.guest.key)].includes(key) ? order : undefined;
}

const impl: AccountBackend = {
  async current() {
    const s = load();
    const u = s.signedIn ? s.users[s.signedIn] : undefined;
    return u && s.signedIn ? { email: s.signedIn, name: u.name, address: u.address, picture: u.picture, country: u.country } : null;
  },
  async signIn(email, password): Promise<SignInResult> {
    await wait();
    const s = load();
    const u = s.users[email.toLowerCase()];
    if (!u || u.hash !== (await hash(email.toLowerCase(), password))) throw new AccountError('auth.error.credentials');
    if (!u.confirmed) return { done: false, next: 'confirm-sign-up' };
    s.signedIn = email.toLowerCase();
    save(s);
    return { done: true };
  },
  async signInWith(provider) {
    // Stands in for the round trip to the provider: one preview account each.
    await new Promise((r) => setTimeout(r, 700));
    const s = load();
    const id = `${provider.id}.preview@example.test`;
    s.users[id] ??= { hash: '', name: `${provider.label} Preview`, confirmed: true };
    s.signedIn = id;
    save(s);
    return { done: true };
  },
  async confirmTotp() {
    throw new AccountError('auth.error.generic');
  },
  async signUp(email, password, name, country) {
    await wait();
    const s = load();
    const id = email.toLowerCase();
    if (s.users[id]?.confirmed) throw new AccountError('auth.error.exists');
    if (!strong(password)) throw new AccountError('auth.error.password');
    s.users[id] = { hash: await hash(id, password), name, confirmed: false, ...(country ? { country } : {}) };
    save(s);
  },
  async confirmSignUp(email, code) {
    await wait();
    const s = load();
    const u = s.users[email.toLowerCase()];
    if (!u || code !== LOCAL_CODE) throw new AccountError('auth.error.code');
    u.confirmed = true;
    save(s);
  },
  async resendCode() {
    await wait();
  },
  async requestReset() {
    await wait();
  },
  async confirmReset(email, code, password) {
    await wait();
    const s = load();
    const u = s.users[email.toLowerCase()];
    if (!u || code !== LOCAL_CODE) throw new AccountError('auth.error.code');
    if (!strong(password)) throw new AccountError('auth.error.password');
    u.hash = await hash(email.toLowerCase(), password);
    save(s);
  },
  async updateAccount(patch) {
    await wait();
    const s = load();
    const u = s.users[me(s)]!;
    Object.assign(u, patch);
    save(s);
    return { email: me(s), name: u.name, address: u.address, picture: u.picture, country: u.country };
  },
  async setPicture(picture) {
    await wait();
    const s = load();
    const u = s.users[me(s)]!;
    if (picture === null) delete u.picture;
    else if (/^data:image\/(webp|png|jpeg);base64,/.test(picture) && picture.length < 200_000) u.picture = picture;
    else throw new AccountError('account.photo.unreadable');
    save(s);
    return { email: me(s), name: u.name, address: u.address, picture: u.picture, country: u.country };
  },
  async signOut() {
    const s = load();
    s.signedIn = null;
    save(s);
  },
  async listOrders() {
    await wait();
    const s = load();
    await stockNow(s);
    return [...(s.orders[me(s)] ?? [])].reverse();
  },
  async getOrder(orderId) {
    await wait();
    const s = load();
    await stockNow(s);
    const order = mine(s, orderId);
    return order ? shown(order) : null;
  },
  async placeOrder(order, guest) {
    await wait();
    needOpen();
    const s = load();
    const phone = cleanAddress(order.shipping.address).phone;
    const accepted = guest ? guestPayments() : shopPayments;
    if (!accepted) throw new AccountError('checkout.error.account');
    if (guest && !phone) throw new AccountError('checkout.error.rejected');
    const user = guest ? guestId(phone!) : me(s);
    const { availability: stock, products } = await localAvailability(order.items.map((i) => i.productId));
    const again = order.attempt && (s.orders[user] ?? []).find((o) => o.attempt === order.attempt && o.status !== 'CANCELLED');
    if (again) return again;
    if ((s.orders[user] ?? []).filter((o) => (o.status === 'CONFIRMED' && !depositIn(o)) || o.holdUntil).length >= shop.holds.unpaidOrders) throw new AccountError('checkout.error.unpaid');
    // Priced from the catalogue and what staff changed in it, as the real API prices from its table.
    const sold = catalogue();
    const items = order.items.map((line) => {
      const p = sold.find((c) => c.id === line.productId);
      if (!p || !p.sizes.includes(line.size) || !p.colors.includes(line.color)) throw new AccountError('checkout.error.rejected');
      if (line.quantity < 1 || line.quantity > shop.maxQuantityPerLine) throw new AccountError('checkout.error.rejected');
      return { ...line, name: p.name, unitPriceCents: p.price * 100 };
    });
    if (!items.length) throw new AccountError('checkout.error.rejected');
    const itemsCents = items.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
    if (itemsCents !== order.itemsCents && !Object.values(products).some((p) => p.hidden)) {
      noteOffers(products);
      throw new AccountError('checkout.error.price');
    }
    const delivery = deliveryOptions(order.shipping.address, itemsCents / 100).find((o) => o.method.id === order.shipping.method);
    if (!delivery || !isComplete(order.shipping.address)) throw new AccountError('checkout.error.rejected');
    const shippingCents = Math.round(delivery.cost * 100);
    if (shippingCents > order.shippingCents) throw new AccountError('checkout.error.delivery');
    const people = [...new Set([user, ...(phone ? [guestId(phone)] : [])])];
    const less = order.promo ? usePromo(order.promo, order.offCents, { items, itemsCents, shippingCents }, people, people.some((p) => s.orders[p]?.some((o) => o.status !== 'CANCELLED'))) : undefined;
    const now = new Date().toISOString();
    const placed: Order = {
      orderId: `${now.replace(/[-:]/g, '').slice(0, 15)}-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      status: 'PENDING_PAYMENT',
      createdAt: now,
      items,
      itemsCents,
      shippingCents,
      totalCents: itemsCents + shippingCents,
      ...less,
      currency: shop.currency,
      shipping: { ...order.shipping, area: delivery.area, days: delivery.days, label: delivery.method.label },
      history: [{ status: 'PENDING_PAYMENT', at: now }],
      locale: order.locale,
      returnTerms: shopReturns,
      ...(order.updates ? { updates: order.updates } : {}),
      ...(order.attempt ? { attempt: order.attempt } : {}),
      ...(guest ? { guest: { key: newGuestKey() } } : {}),
    };
    if (order.payment) {
      placed.payment = choose(placed, order.payment);
      if (!placed.payment.provider && !placed.payment.first) advance(placed, 'CONFIRMED');
    }
    if (placed.status === 'PENDING_PAYMENT') placed.holdUntil = inMinutes(shop.holds.minutes);
    const short = items.some((i) => {
      const { left } = variantStock(stock[i.productId], i.color, i.size);
      return left !== undefined && left < i.quantity;
    });
    if (short) throw new AccountError('checkout.error.stock', Object.fromEntries(items.map((i) => [i.productId, stock[i.productId] ?? {}])));
    Object.assign(placed, await reserve(s, items));
    (s.orders[user] ??= []).push(placed);
    save(s);
    countPromo(placed, people, 1);
    keepGuestOrder(placed);
    return placed;
  },
  async findOrder(number, phone, country) {
    await wait();
    const s = load();
    const whole = parsePhone(phone, country);
    const order = s.orders[guestId(whole ?? '')]?.find((o) => orderNumber(o.orderId) === number);
    if (!order) throw new AccountError('order.error.not-found');
    const seen = shown(order);
    keepGuestOrder(seen);
    return seen;
  },
  async startPayment(orderId, choice) {
    await wait();
    const s = load();
    const order = mine(s, orderId);
    if (!order) throw new AccountError('order.error.not-found');
    settle(order);
    if (order.status === 'PENDING_PAYMENT') needOpen();
    const attempts = order.payment?.attempts ?? [];
    let url: string | undefined;
    if (order.status === 'PENDING_PAYMENT' && !attempts.some((a) => a.state === 'processing') && !order.cancelAsked) {
      const way = choose(order, choice ?? order.payment ?? { method: '', country: pageCountry() });
      const { first, ...rest } = way;
      // What is paid now: all of it, or the part before the courier collects the rest.
      const { cents, ...now }: FirstPart = first ?? { ...rest, cents: 0 };
      if (now.provider) {
        const id = crypto.randomUUID();
        const back = `/${document.documentElement.lang}/account/order/?id=${encodeURIComponent(orderId)}&paid=1${order.guest ? '&guest=1' : ''}`;
        url = `/__dev/pay?${new URLSearchParams({ id, method: now.method, amount: now.amount, currency: now.currency, back })}`;
        order.payment = { ...way, attempts: [...attempts, { ...now, ...(first ? { rest: { ...rest, cents } } : {}), id, url, at: new Date().toISOString(), until: inMinutes(15), state: 'open' }] };
        if (order.holdUntil && order.holdUntil < inMinutes(18)) order.holdUntil = inMinutes(18);
      } else {
        order.payment = { ...way, attempts };
        advance(order, 'CONFIRMED');
      }
    }
    save(s);
    return { order: shown(order), ...(url ? { url } : {}) };
  },
  async cancelOrder(orderId, cancel) {
    await wait();
    const s = load();
    const order = mine(s, orderId);
    if (!order || shown(order).guest?.found) throw new AccountError('order.error.not-found');
    const how = cancelWay(settle(order));
    if (cancel ? !how : order.status === 'CANCELLED') throw new AccountError('order.cancel.error');
    if (!cancel) delete order.cancelAsked;
    else if (how === 'ask' || how === 'wait') order.cancelAsked ??= new Date().toISOString();
    else {
      delete order.cancelAsked;
      order.cancelledBecause = 'asked';
      advance(order, 'CANCELLED');
      take(s, order.held ?? order.items, -1);
      countPromo(order, peopleOf(s, order), -1);
    }
    save(s);
    return shown(order);
  },
  async setUpdates(orderId, updates) {
    await wait();
    const s = load();
    const order = mine(s, orderId);
    if (!order) throw new AccountError('order.error.not-found');
    if (updates) order.updates = updates;
    else delete order.updates;
    save(s);
    return shown(order);
  },
  async askReturn(orderId, wanted) {
    await wait();
    const s = load();
    const order = mine(s, orderId);
    if (!order || shown(order).guest?.found) throw new AccountError('order.error.not-found');
    await openReturn(s, order, wanted);
    save(s);
    return shown(order);
  },
  async cancelReturn(orderId, returnId) {
    await wait();
    const s = load();
    const order = mine(s, orderId);
    if (!order) throw new AccountError('order.error.not-found');
    moveReturn(s, order, returnId, 'CANCELLED');
    save(s);
    return shown(order);
  },
  async checkPayment(orderId) {
    await wait();
    const s = load();
    const order = mine(s, orderId);
    if (!order) throw new AccountError('order.error.not-found');
    settle(order);
    save(s);
    return shown(order);
  },
};

/** Follows infra/functions/admin.py. */
const seen = (order: LocalOrder, userId: string): ShopOrder => {
  const { handover, guest, ...rest } = order;
  return { ...rest, userId, ...(guest ? { guest: {} } : {}), ...(handover ? { handover: { ...handover, code: undefined } } : {}) };
};
const isHere = (order: LocalOrder, place?: string) => !place || (order.places ?? [MAIN]).includes(place);
async function everyOrder(): Promise<{ s: Store; all: ShopOrder[]; others: ShopOrder[] }> {
  await wait();
  const { place } = enter('orders.view');
  const s = load();
  await stockNow(s);
  const every = Object.entries(s.orders).flatMap(([user, orders]) => orders.map((o) => ({ here: isHere(o, place), order: seen(o, user) })));
  return { s, all: every.filter((x) => x.here).map((x) => x.order), others: every.filter((x) => !x.here).map((x) => x.order) };
}
/** Keeps where its pieces are, and the places that have to do with it. */
function keep(order: LocalOrder, held: HeldLine[]) {
  order.held = held;
  order.places = [...new Set([...held.map(placeOf), ...held.flatMap((h) => h.from ?? [])])];
}
function packPart(order: LocalOrder, place?: string) {
  const parts = partsOf(order);
  if (parts.length < 2) {
    if (order.held) keep(order, order.held.map(({ from: _, ...h }) => h));
    return advance(order, 'PACKED');
  }
  if (!parts.some((p) => p.place === place)) throw new AccountError('admin.error.rejected');
  keep(order, order.held!.map((h) => (placeOf(h) === place ? { ...h, packed: true } : h)));
  if (order.held!.every((h) => h.packed)) advance(order, 'PACKED');
}
/** Not packed after all: back to the step before. */
function unpackPart(order: LocalOrder, place?: string) {
  const parts = partsOf(order);
  const part = parts.length > 1 ? parts.find((p) => p.place === place) : parts[0]!;
  if (!part) throw new AccountError('admin.error.rejected');
  if (order.status !== 'PACKED' && (parts.length < 2 || !part.packed)) throw new AccountError('admin.error.changed');
  if (order.held) keep(order, order.held.map(({ packed, ...h }) => (packed && placeOf(h) !== part.place ? { ...h, packed } : h)));
  if (order.status !== 'PACKED') return;
  order.history = order.history!.filter((h) => h.status !== 'PACKED');
  order.status = order.history.findLast((h) => ['PAID', 'CONFIRMED'].includes(h.status))?.status ?? 'CONFIRMED';
}
/** What that place has itself is taken there; the rest is brought over. */
async function bringTo(s: Store, order: LocalOrder, to: string) {
  if (!order.held?.length || !placeList().some((p) => p.id === to && p.sends)) throw new AccountError('admin.error.rejected');
  const all = await rowsNow(s);
  const at = (place: string) => (place === MAIN ? {} : { place });
  keep(
    order,
    order.held.map(({ place, from, packed, ...h }) => {
      const was = place ?? MAIN;
      if (was === to) return { ...h, ...at(to), ...(from ? { from } : {}), ...(packed ? { packed } : {}) };
      if (from === to) return { ...h, ...at(to) };
      const spare = kept(all[h.productId], to);
      const v = variantKey(h.color, h.size);
      if (from || (spare[v] ?? 0) < h.quantity) return { ...h, ...at(to), from: from ?? was };
      spare[v]! -= h.quantity;
      take(s, [{ ...h, ...at(was) }], -1);
      take(s, [{ ...h, ...at(to) }]);
      return { ...h, ...at(to) };
    }),
  );
}
/** Follows in_their_place() in infra/functions/admin.py. */
function inTheirPlace(order: LocalOrder, action: OrderAction, theirs: string) {
  const parts = partsOf(order).map((p) => p.place);
  const place = 'place' in action && action.place ? action.place : parts[0];
  const others =
    !isHere(order, theirs) ||
    (['pack', 'unpack', 'brought', 'return'].includes(action.do) && place !== theirs) ||
    (action.do === 'send' && ['PAID', 'CONFIRMED'].includes(order.status) && parts.some((p) => p !== theirs)) ||
    (action.do === 'bring' && action.to !== theirs);
  if (others) throw new AccountError('admin.error.place');
}
export const admin: AdminBackend = {
  async list(id, after) {
    const { all } = await everyOrder();
    const view = orderViews.find((v) => v.id === id)!;
    const by = (o: Order) => (view.returns ? o.returns!.filter((r) => returnStep(r.status)?.next.length).map((r) => r.history.at(-1)!.at).sort()[0]! : o.createdAt);
    const sign = view.first === 'oldest' ? 1 : -1;
    const found = all.filter((o) => inView(o, view)).sort((a, b) => sign * by(a).localeCompare(by(b))).filter((o) => !after || sign * by(o).localeCompare(after) > 0);
    const orders = found.slice(0, PAGE_SIZE);
    return {
      orders,
      ...(found.length > PAGE_SIZE ? { next: by(orders.at(-1)!) } : {}),
      ...(after ? {} : { counts: Object.fromEntries(orderViews.filter((v) => v.count).map((v) => [v.id, all.filter((o) => inView(o, v)).length])), ...(placeList().length > 1 ? { places: placeList() } : {}) }),
    };
  },
  async search(asked) {
    const { all, others } = await everyOrder();
    const found = all.filter((o) => matches(o, asked)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const elsewhere = [...new Set(others.filter((o) => matches(o, asked)).flatMap((o) => o.places ?? [MAIN]))];
    return { orders: found.slice(0, PAGE_SIZE), cut: found.length > PAGE_SIZE, ...(elsewhere.length ? { elsewhere } : {}) };
  },
  async done(orderId) {
    enter('orders.view');
    const s = load();
    const cash = s.cash?.[orderId];
    return { done: s.done?.[orderId] ?? [], ...(cash ? { cash } : {}) };
  },
  async act({ orderId, userId }, action) {
    const { s } = await everyOrder();
    const order = s.orders[userId]?.find((o) => o.orderId === orderId);
    const { who, place: theirs } = enter(needed(action, !!order && moneyIn(order)));
    if (order && theirs) inTheirPlace(order, action, theirs);
    /** What it did is at the time the order says it happened. */
    const wrote = (now: Store) => {
      const o = now.orders[userId]!.find((x) => x.orderId === orderId)!;
      const part = action.do === 'unpack' || action.do === 'bring' || action.do === 'brought' || (action.do === 'pack' && o.status !== 'PACKED');
      const at = action.do === 'refund' ? o.refundedAt! : part || action.do === 'cash' ? new Date().toISOString() : action.do === 'return' ? o.returns!.find((r) => r.id === action.return)!.history.at(-1)!.at : o.history!.at(-1)!.at;
      ((now.done ??= {})[orderId] ??= []).push({ at, do: action.do, by: who.name, ...(action.do === 'send' && action.by === 'courier' && action.name ? { with: action.name } : {}) });
      save(now);
      return seen(o, userId);
    };
    const at = (...from: string[]) => {
      if (!order || !from.includes(order.status)) throw new AccountError('admin.error.changed');
      return order;
    };
    const LEAVES = ['PAID', 'CONFIRMED', 'PACKED', 'SHIPPED'];
    let courier: string | undefined;
    if (action.do === 'pack') packPart(at('PAID', 'CONFIRMED'), action.place);
    else if (action.do === 'unpack') unpackPart(at('PAID', 'CONFIRMED', 'PACKED'), action.place);
    else if (action.do === 'bring') await bringTo(s, at('PAID', 'CONFIRMED'), action.to);
    else if (action.do === 'brought') {
      if (!at('PAID', 'CONFIRMED').held?.some((h) => h.from)) throw new AccountError('admin.error.changed');
      keep(order!, order!.held!.map(({ from: _, ...h }) => h));
    } else if (action.do === 'send' && action.by === 'courier') {
      if (at(...LEAVES).tracking) throw new AccountError('admin.error.changed');
      courier = localSendOut(orderId, action.name);
      return { order: wrote(load()), courier };
    } else if (action.do === 'send') {
      const { carrier, number, url, more } = action;
      if (at(...LEAVES).handover) throw new AccountError('admin.error.changed');
      order!.tracking = { carrier, ...(number ? { number } : {}), ...(url ? { url } : {}), ...(more?.length ? { more } : {}) };
      if (order!.status !== 'SHIPPED') advance(order!, 'SHIPPED');
    } else if (action.do === 'deliver') {
      advance(at('SHIPPED'), 'DELIVERED');
      const now = new Date().toISOString();
      if (order!.handover) order!.handover = { link: order!.handover.link, at: now, by: 'shop' };
      if (order!.payment && !order!.payment.provider) order!.payment.paidAt = now;
      collected(s, order!, now);
    } else if (action.do === 'cash') {
      if (!order || !s.cash?.[orderId]) throw new AccountError('admin.error.changed');
      delete s.cash[orderId];
    } else if (action.do === 'cancel') {
      const reason = cancelReasons.find((r) => r.id === action.reason);
      if (!order || !canCancel(order) || !reason?.when.includes(order.status)) throw new AccountError('admin.error.changed');
      const paid = moneyIn(order);
      if (paid && !action.refunded && !(action.refunded === false && mayKeep(order, reason))) throw new AccountError('admin.error.rejected');
      advance(order, 'CANCELLED');
      order.cancelledBecause = reason.id;
      if (paid && action.refunded) order.refundedAt = new Date().toISOString();
      else if (paid) order.depositKept = true;
      if (order.handover) (s.cancelledLinks ??= {})[order.handover.link] = orderId;
      delete order.handover;
      if (reason.resell !== false) take(s, order.held ?? order.items, -1);
      countPromo(order, peopleOf(s, order), -1);
    } else if (action.do === 'refund') {
      if (!at('CANCELLED').depositKept) throw new AccountError('admin.error.changed');
      delete order!.depositKept;
      order!.refundedAt = new Date().toISOString();
    } else {
      if (['ACCEPTED', 'REFUSED'].includes(action.status) && !action.note?.trim()) throw new AccountError('admin.error.rejected');
      try {
        moveReturn(s, at('DELIVERED'), action.return, action.status, action.note?.trim(), action.resell, action.place);
      } catch {
        throw new AccountError('admin.error.changed');
      }
    }
    return { order: wrote(s) };
  },
};

export default impl;
