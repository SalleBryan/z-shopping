// How an order can be paid: the shop's payments.json, narrowed to what works
// for this shopper and this delivery. Mobile money is offered where people
// have wallets (src/data/wallets.json) and where the wallet's currency is the
// shop's, or at an official parity with it, so what the shopper pays is always
// worth what the shop is owed. Cash is in the money of the place it goes to,
// under the same condition. The order API applies the same rules
// (infra/functions/payment_rules.py); payments.cases.json holds the examples
// both are tested with.
import { backend, backendMode } from '@/lib/backend';
import type { Localized } from '@/lib/i18n';
import markets from '@/data/markets.json';
import methodsJson from '@/data/payment-methods.json';
import wallets from '@/data/wallets.json';
import { shop } from '@/lib/shop';
import paymentsJson from '@shop/payments.json';

/** One of the ways to pay the platform knows (src/data/payment-methods.json). */
export interface PaymentMethod {
  id: string;
  /** Paid at once, on the provider's own page. */
  online: boolean;
  icon: string;
  label: Localized;
}
/** A way to pay the shop accepts. */
export interface ShopPayment {
  id: string;
  provider?: string;
  /** Only for these delivery areas. */
  areas?: string[];
  /** The highest order total, in the shop's currency. */
  upTo?: number;
  /** For one paid on delivery, what is paid online before it leaves: what delivery costs, or this many hundredths of it all. */
  first?: 'delivery' | number;
}
/** A way to pay an order, as the API keeps it. */
export interface PaymentWay {
  method: string;
  provider?: string;
  /** Whose mobile money. */
  country?: string;
  currency: string;
  amount: string;
}
/** What is paid online before an order leaves, when the courier collects the rest; `cents` in the shop's currency. */
export interface FirstPart extends PaymentWay {
  cents: number;
}
/** A way to pay on offer. With `first`, its amount is what the courier collects after that, and `whole` the two together. */
export interface PaymentOffer extends PaymentWay {
  first?: { cents: number; whole: string; ways: PaymentWay[] };
}
export interface PaymentAttempt extends PaymentWay {
  id: string;
  at: string;
  /** When its page closes. */
  until?: string;
  /** The provider's page. */
  url: string;
  state: 'open' | 'processing' | 'paid' | 'failed';
  /** Why it failed, when the provider says (payment.reason.*). */
  reason?: string;
  /** What the courier collects once this is paid, and how much this was worth. */
  rest?: PaymentWay & { cents: number };
}
export type OrderPayment = PaymentWay & {
  attempts?: PaymentAttempt[];
  /** When the courier collected it, for an order paid on delivery. */
  paidAt?: string;
  /** What was paid before that, once the order is confirmed; its amount is not in the one above. */
  first?: FirstPart;
};
/** What the shopper picked; the API works out the rest. */
export interface PaymentChoice {
  method: string;
  country?: string;
  /** How the part before it leaves is paid, and how much the page said it was. */
  first?: { method: string; cents: number };
}

/** Who may order without an account: anyone, only who pays online, or nobody. */
export type GuestRule = 'anyone' | 'online' | 'account';

export const paymentMethods: PaymentMethod[] = methodsJson.methods;
export const shopPayments = paymentsJson.methods as ShopPayment[];
export const paymentMethod = (id: string) => paymentMethods.find((m) => m.id === id);
const WALLETS = wallets.countries as Record<string, { operators: string[]; currencies: Record<string, number> }>;
const FIXED = markets.fixed as Record<string, number>;

/** The operators of a country's mobile money, as people know them. */
export const walletNames = (country: string): string[] => WALLETS[country]?.operators ?? [];

/** Whether this build can take payments through a provider: all of them on the local stand-in. */
const isOn = (provider?: string) => !provider || backendMode === 'local' || backend.paymentProviders.includes(provider);

/** The ways to pay the shop takes, some perhaps only in some places. */
export const paymentsOffered = (): ShopPayment[] => shopPayments.filter((m) => isOn(m.provider));

/** The ways to pay for people without an account, by the shop's rule: null when they need one. */
export function forGuests(methods: ShopPayment[], rule?: string): ShopPayment[] | null {
  if (rule === 'account') return null;
  if (rule !== 'online') return methods;
  const online = methods.filter((m) => m.provider);
  return online.length ? online : null;
}
export const guestRule = (paymentsJson as { guests?: GuestRule }).guests;
export const guestPayments = (): ShopPayment[] | null => forGuests(paymentsOffered(), guestRule);

function convert(cents: number, from: string, to: string, places: number): string | null {
  let amount = cents / 100;
  if (to !== from) {
    if (!FIXED[to] || !FIXED[from]) return null;
    amount = (amount * FIXED[to]) / FIXED[from];
  }
  const unit = 10 ** places;
  return (Math.round(amount * unit + 1e-6) / unit).toFixed(places);
}

/** What a courier collects: the money of the place, in amounts there are coins for. */
function cash(cents: number, from: string, country: string): { currency: string; amount: string } | null {
  const currency = (wallets.currencies as Record<string, string>)[country] ?? '';
  const exact = convert(cents, from, currency, 6);
  if (!exact) return null;
  const step = (markets.cash as Record<string, number>)[currency] ?? 0.01;
  return { currency, amount: plain(Math.round(Math.round(Number(exact) / step + 1e-6) * step * 100)) };
}

const plain = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

export interface PaymentQuestion {
  /** The shopper's country, then the one the order goes to. */
  payer: string;
  receiver: string;
  /** Delivery area (shipping.json). */
  area?: string;
  /** In hundredths of the shop's currency. */
  cents: number;
  /** What delivery costs in that. */
  delivery?: number;
}

/** What is paid online before an order paid on delivery leaves: what delivery costs, or a share of it all in whole units. */
export function askedFirst(rule: ShopPayment['first'], cents: number, delivery = 0): number {
  const asked = rule === 'delivery' ? delivery : Math.floor((cents * (rule ?? 0) + 5000) / 10_000) * 100;
  return asked < cents ? asked : 0;
}

/** Every way to pay for an order, in the shop's order. */
export function waysToPay({ payer, receiver, area, cents, delivery }: PaymentQuestion, methods = shopPayments, currency = shop.currency): PaymentOffer[] {
  return methods.flatMap((m): PaymentOffer[] => {
    if (!isOn(m.provider) || (m.areas && !m.areas.includes(area ?? '')) || (m.upTo !== undefined && cents > Math.round(m.upTo * 100))) return [];
    const way = { method: m.id, ...(m.provider ? { provider: m.provider } : {}) };
    if (m.id === 'cash') {
      const asked = askedFirst(m.first, cents, delivery);
      const due = cash(cents - asked, currency, receiver);
      const ways = asked ? waysToPay({ payer, receiver, area, cents: asked }, methods.filter((x) => x.provider), currency) : [];
      if (!due || (asked && !ways.length)) return [];
      return [{ ...way, ...due, ...(asked ? { first: { cents: asked, whole: cash(cents, currency, receiver)!.amount, ways } } : {}) }];
    }
    if (m.id !== 'mobile_money') return [{ ...way, currency, amount: plain(cents) }];
    for (const country of [payer, receiver])
      for (const [code, places] of Object.entries(WALLETS[country]?.currencies ?? {})) {
        const amount = convert(cents, currency, code, places);
        if (amount) return [{ ...way, country, currency: code, amount }];
      }
    return [];
  });
}

/** What to keep on an order for what the shopper picked; undefined when it is not on offer, or asks for more first than they were shown. */
export function choosePayment(choice: PaymentChoice | OrderPayment, ways: PaymentOffer[]): OrderPayment | undefined {
  const way = ways.find((w) => w.method === choice.method);
  if (!way?.first) return way as OrderPayment | undefined;
  const { first, ...rest } = way;
  const before = first.ways.find((w) => w.method === choice.first?.method);
  return before && choice.first!.cents >= first.cents ? { ...rest, first: { ...before, cents: first.cents } } : undefined;
}

/** Whether the part paid before an order leaves has come in: it is confirmed by nothing else. */
export const depositIn = (order: { payment?: OrderPayment; history?: { status: string }[] }) => !!order.payment?.first && !!order.history?.some((h) => h.status === 'CONFIRMED');

/** Everything an order costs in the money it is paid in; undefined when its two parts are in different ones. */
export function wholeOf({ amount, currency, first }: OrderPayment): string | undefined {
  if (!first) return amount;
  if (first.currency !== currency) return undefined;
  const places = Math.max(...[amount, first.amount].map((a) => a.split('.')[1]?.length ?? 0));
  return (Number(amount) + Number(first.amount)).toFixed(places);
}
