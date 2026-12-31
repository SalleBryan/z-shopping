// The account and order contract the islands use. Two implementations sit
// behind it: Amazon Cognito plus the order API (src/lib/account-aws.ts), and a
// local stand-in for `astro dev` (src/lib/local-backend.ts). Each is loaded
// only on the pages that need it, so Amplify never ships to catalogue pages.
import type { Address } from '@/lib/address';
import { backendMode } from '@/lib/backend';
import type { Localized } from '@/lib/i18n';
import { setCountry } from '@/lib/market';
import type { Availability } from '@/lib/inventory';
import type { Updates } from '@/lib/messages';
import { dropDraft } from '@/lib/checkout-draft';
import { keepFresh } from '@/lib/fresh-page';
import type { HeldLine } from '@/lib/places';
import type { OrderPayment, PaymentChoice } from '@/lib/payments';
import type { Promo, UsedPromo } from '@/lib/promos';
import type { NewReturn, OrderReturn, ShopReturns } from '@/lib/returns';
import { setSession } from '@/stores/session';

export interface Account {
  email: string;
  name: string;
  address?: Address;
  /** Profile photo: a small square image URL (a data URL on the local stand-in). */
  picture?: string;
  /** Where they shop from (ISO code): decides the currency prices are shown in. */
  country?: string;
}

export type SignInResult = { done: true } | { done: false; next: 'confirm-sign-up' | 'totp' | 'new-password' };

export interface OrderLine {
  productId: string;
  name: Localized;
  size: string;
  color: string;
  quantity: number;
  unitPriceCents: number;
  /** Its part of what a promo code took off the pieces. */
  offCents?: number;
}

/** With a carrier: what finds it there. */
export interface Parcel {
  carrier: string;
  number?: string;
  url?: string;
}

export interface Order {
  orderId: string;
  /** Which attempt it came from (NewOrder.attempt); the API keeps a hash of it. */
  attempt?: string;
  status: string;
  createdAt: string;
  items: OrderLine[];
  itemsCents?: number;
  /** What was asked for it: nothing when a promo code paid for it. */
  shippingCents?: number;
  promo?: UsedPromo;
  /** Missing, like every price of it, when it was found by its number and phone after it left (`guest.found`). */
  totalCents: number;
  currency: string;
  /** `days`: the working days promised when it was placed. */
  shipping?: { method: string; area?: string; days?: [number, number]; address: Address; /** What the way to deliver it was called that day. */ label?: Localized };
  /** How it is or will be paid; missing until a way is picked. */
  payment?: OrderPayment;
  /** Status changes, oldest first. */
  history?: { status: string; at: string }[];
  /** Until when it keeps its pieces unpaid; missing when there is no limit. */
  holdUntil?: string;
  /** `unpaid`: it ran out of time; any other is one of the shop's reasons (src/data/admin.json). */
  cancelledBecause?: string;
  /** When its customer asked the shop to cancel it (src/lib/cancel.ts). */
  cancelAsked?: string;
  /** Where its pieces are kept, and those packed already. */
  held?: HeldLine[];
  /** When its money was given back, for a paid order the shop cancelled. */
  refundedAt?: string;
  /** The shop kept what was paid first, for a trip made for nothing. */
  depositKept?: boolean;
  /** `more`: its other parcels, when it left from several places. */
  tracking?: Parcel & { more?: Parcel[] };
  /** Brought by the shop's courier: the code to tell them, then when it was handed over, `by` the shop's word when no code was given. `link` says nothing by itself. */
  handover?: { link: string; code?: string; at?: string; by?: string; /** What the courier said when it was not delivered, or `locked` after too many wrong codes. */ problem?: { why: string; at: string } };
  /** What was sent back, or asked to be, oldest first. */
  returns?: OrderReturn[];
  /** The shop's own return terms when it was placed, which it keeps. */
  returnTerms?: ShopReturns;
  /** Where they asked to be told about it; missing when they did not. */
  updates?: Updates;
  /** The language it was placed in. */
  locale?: string;
  /** Placed without an account. Its customer has the `key` that opens it; `found` when all they had was its number and phone, which open less. */
  guest?: { key?: string; found?: boolean };
}

export interface NewOrder {
  items: { productId: string; size: string; color: string; quantity: number }[];
  shipping: { method: string; address: Address };
  payment?: PaymentChoice;
  updates?: Updates;
  /** What the customer was shown for the pieces. The order is refused if they cost something else by now. */
  itemsCents: number;
  /** And for its delivery: it is refused if that costs more by now. */
  shippingCents: number;
  /** A code, and what the customer was shown that it takes off. */
  promo?: string;
  offCents?: number;
  locale: string;
  /** Known only to this browser: the same when it sends the order again (lib/connection.ts). */
  attempt?: string;
}

export interface AccountBackend {
  current(): Promise<Account | null>;
  signIn(email: string, password: string): Promise<SignInResult>;
  /**
   * Sign in through a social provider (its Cognito name, e.g. Google). On AWS
   * this leaves the page for the provider and comes back to the sign-in page;
   * the local stand-in signs straight in.
   */
  signInWith(provider: { id: string; cognito: string; label: string }): Promise<SignInResult>;
  confirmTotp(code: string): Promise<SignInResult>;
  signUp(email: string, password: string, name: string, country?: string): Promise<void>;
  confirmSignUp(email: string, code: string): Promise<void>;
  resendCode(email: string): Promise<void>;
  requestReset(email: string): Promise<void>;
  confirmReset(email: string, code: string, password: string): Promise<void>;
  updateAccount(patch: Partial<Pick<Account, 'name' | 'address' | 'country'>>): Promise<Account>;
  /**
   * Save or remove the profile photo. Missing where photos cannot be stored
   * yet (AWS, until image storage lands), and the UI then hides the option.
   */
  setPicture?(picture: string | null): Promise<Account>;
  signOut(): Promise<void>;
  listOrders(): Promise<Order[]>;
  getOrder(orderId: string): Promise<Order | null>;
  /** `guest`: without an account; the order is then kept on this device (src/stores/guest-orders.ts). */
  placeOrder(order: NewOrder, guest?: boolean): Promise<Order>;
  /** A guest's order again, by its number and the phone number it was placed with. */
  findOrder(number: string, phone: string, country: string): Promise<Order>;
  /**
   * Pay for an order, the way it was placed with or another one. With a `url`,
   * the shopper goes there to approve it; without one, the order says why.
   */
  startPayment(orderId: string, choice?: PaymentChoice): Promise<{ order: Order; url?: string }>;
  /** The order, after asking the provider about any payment still undecided. */
  checkPayment(orderId: string): Promise<Order>;
  /** Cancel an order, or have the shop asked to; `false`: keep it after all. */
  cancelOrder(orderId: string, cancel: boolean): Promise<Order>;
  /** Ask for messages about an order, or null to stop them. */
  setUpdates(orderId: string, updates: Updates | null): Promise<Order>;
  /** Ask to send pieces of a delivered order back. */
  askReturn(orderId: string, wanted: NewReturn): Promise<Order>;
  /** Call off a return the shop does not have yet. */
  cancelReturn(orderId: string, returnId: string): Promise<Order>;
}

/** Failure with a message key from src/i18n, so the UI can show it in any language. */
export class AccountError extends Error {
  constructor(
    public readonly key: string,
    /** What is left of the pieces asked for, when that is why. */
    public readonly stock?: Record<string, Availability>,
    /** What a refused promo code gives by now, or when it starts. */
    public readonly promo?: { promo?: Promo; starts?: string },
  ) {
    super(key);
  }
}

let loading: Promise<AccountBackend> | undefined;

/** The backend for this build, or null when none is configured (production without env). */
export async function accountBackend(): Promise<AccountBackend | null> {
  if (backendMode === 'off') return null;
  keepFresh();
  loading ??= (backendMode === 'aws' ? import('@/lib/account-aws') : import('@/lib/local-backend')).then((m) => m.default);
  const impl = await loading;
  return withSession(impl);
}

/** Keeps the small header session (name and email) in step with sign-in and sign-out. */
function withSession(impl: AccountBackend): AccountBackend {
  const remember = (a: Account | null) => {
    setSession(a ? { name: a.name, email: a.email, picture: a.picture } : null);
    // The account's country decides the market on every device they sign in on.
    // Mid sign-in the page is about to move on anyway, so it is not reloaded.
    if (a?.country) setCountry(a.country, typeof document !== 'undefined' && !document.querySelector('[data-auth-flow]'));
    return a;
  };
  return {
    ...impl,
    current: () => impl.current().then(remember),
    signIn: async (e, p) => {
      const r = await impl.signIn(e, p);
      if (r.done) remember(await impl.current());
      return r;
    },
    signInWith: async (p) => {
      const r = await impl.signInWith(p);
      if (r.done) remember(await impl.current());
      return r;
    },
    confirmTotp: async (c) => {
      const r = await impl.confirmTotp(c);
      if (r.done) remember(await impl.current());
      return r;
    },
    updateAccount: (patch) => impl.updateAccount(patch).then((a) => remember(a)!),
    ...(impl.setPicture ? { setPicture: (p: string | null) => impl.setPicture!(p).then((a) => remember(a)!) } : {}),
    signOut: () => impl.signOut().then(() => (dropDraft(), void remember(null))),
  };
}
