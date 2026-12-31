// The shop's own side of its orders: the lists they are kept in, who a search
// means, and what to write to a customer by hand. The lists and the reasons to
// cancel are in src/data/admin.json, which the order API reads too
// (infra/functions/admin.py); admin.cases.json holds the examples both are
// tested with. Only the API decides who may see any of it.
import adminJson from '@/data/admin.json';
import messagesJson from '@/data/messages.json';
import type { Order, Parcel } from '@/lib/account';
import { deliveryEstimate, isLate } from '@/lib/delivery';
import { isLocale, DEFAULT_LOCALE, pick, type Locale, type Localized } from '@/lib/i18n';
import { messageChannels } from '@/lib/messages';
import type { HeldLine, Place } from '@/lib/places';
import { depositIn } from '@/lib/payments';
import { returnStep, returnTerms } from '@/lib/returns';
import { shop } from '@/lib/shop';
import type { CashDue } from '@/lib/summary';
import { whatsApp } from '@/lib/whatsapp';
import { orderLink } from '@/stores/guest-orders';
import { orderNumber, orderStatuses } from '@/lib/site-data';

export interface OrderView {
  id: string;
  statuses: string[];
  /** Orders with a return under way, whatever their status. */
  returns?: boolean;
  first: string;
  count: boolean;
  label: Localized;
}
export interface CancelReason {
  id: string;
  when: string[];
  resell?: boolean;
  /** When what was paid first may be kept, of a parcel that left: always, or unless the law gives delivery back. */
  keeps?: string;
  label: Localized;
  /** What the customer reads. */
  told: Localized;
}
/** An order with whose it is. It never has the customer's handover code. In a shop with several places: where its pieces are, and the places that have to do with it. */
export type ShopOrder = Order & { userId: string; held?: HeldLine[]; places?: string[] };

export type OrderAction =
  /** `place`: which part of it, when it is in several. */
  | { do: 'pack'; place?: string }
  /** Not packed after all; `place` as above. */
  | { do: 'unpack'; place?: string }
  /** Pack all of it in one place, and: what was on its way there has arrived. */
  | { do: 'bring'; to: string }
  | { do: 'brought' }
  /** `name`: who carries it, for the shop only. */
  | { do: 'send'; by: 'courier'; name?: string }
  | ({ do: 'send'; by: 'carrier'; more?: Parcel[] } & Parcel)
  | { do: 'deliver' }
  /** What was collected at the door has reached the shop. */
  | { do: 'cash' }
  /** `refunded`: whether what was already paid was given back; false keeps it, where that may be. */
  | { do: 'cancel'; reason: string; refunded?: boolean }
  /** What was kept went back after all. */
  | { do: 'refund' }
  | { do: 'return'; return: string; status: string; note?: string; resell?: boolean; place?: string };

export interface OrderPage {
  orders: ShopOrder[];
  /** Asks for the page after this one. */
  next?: string;
  /** How many wait in each list, with its first page. */
  counts?: Record<string, number>;
  /** The shop's places, with its first page, when it has several. */
  places?: Place[];
  /** A search that did not look at every order, or found more than it shows. */
  cut?: boolean;
  /** For someone who works in one place: the other places of orders the search found and they cannot open. */
  elsewhere?: string[];
}
export interface Beside {
  /** Who took which of its steps, each at the very time the order's history has. `with`: the courier it was given to. */
  done: { at: string; do?: string; by: string; with?: string }[];
  /** Its cash, until that reached the shop. */
  cash?: CashDue;
}
export interface AdminBackend {
  list(view: string, after?: string): Promise<OrderPage>;
  search(asked: string): Promise<OrderPage>;
  /** `courier`: the secret of a new courier's link, given this once. */
  act(order: Pick<ShopOrder, 'orderId' | 'userId'>, action: OrderAction): Promise<{ order: ShopOrder; courier?: string }>;
  /** What is kept beside an order, where its customer does not see it. */
  done(orderId: string): Promise<Beside>;
}

export const PAGE_SIZE = adminJson.pageSize;
export const orderViews: OrderView[] = adminJson.views;
export const cancelReasons: CancelReason[] = adminJson.cancelReasons;

export const hasOpenReturn = (order: Pick<Order, 'returns'>) => (order.returns ?? []).some((r) => returnStep(r.status)?.next.length);
export const inView = (order: Order, view: OrderView) => (view.returns ? hasOpenReturn(order) : view.statuses.includes(order.status));

/** Small letters without accents. */
const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/** Whether an order is one someone means by its number, its customer's name or their phone. */
export function matches(order: { orderId: string; shipping?: { address: { name: string; phone?: string } } }, asked: string): boolean {
  const words = plain(asked).split(/\s+/).filter(Boolean);
  const typed = asked.replace(/\D/g, '');
  // A phone is kept without the 0 it is dialled with; three digits are left of "0639".
  const digits = typed.replace(/^0+/, '');
  const address = order.shipping?.address;
  if (words.length === 1 && words[0]!.length >= 3 && orderNumber(order.orderId).toLowerCase().startsWith(words[0]!.replace(/^#+/, ''))) return true;
  if (typed.length >= 4 && digits.length >= 3 && /^[\d\s().+/-]+$/.test(asked) && (address?.phone ?? '').replace(/\D/g, '').includes(digits)) return true;
  return words.length > 0 && words.every((w) => plain(address?.name ?? '').includes(w));
}

export const isPaidOnline = (order: Pick<Order, 'history'>) => !!order.history?.some((h) => h.status === 'PAID');
/** Whether the customer already paid online, all of it or a part before it leaves. */
export const moneyIn = (order: Pick<Order, 'history' | 'payment'>) => isPaidOnline(order) || depositIn(order);
/** Whether the shop may keep what was paid first when it cancels for this reason. Follows infra/functions/admin.py. */
export const mayKeep = (order: Order, reason?: CancelReason, law = returnTerms(order.shipping?.address.country ?? shop.country).delivery) =>
  !!reason?.keeps && order.status === 'SHIPPED' && depositIn(order) && (reason.keeps === 'always' || !law);
/** One its customer may be paying right now ends by itself. */
/** Whether its customer waits for the shop to cancel it (cancel.ts). Not once it left. */
export const asksToCancel = (order: Pick<Order, 'status' | 'cancelAsked'>) => !!order.cancelAsked && adminJson.customerCancels.ask.includes(order.status);

export const canCancel = (order: Order) => cancelReasons.some((r) => r.when.includes(order.status)) && !(order.status === 'PENDING_PAYMENT' && (order.holdUntil || order.payment?.attempts?.length));
export const lateBy = (order: Order, now = new Date()) => {
  const estimate = deliveryEstimate(order, orderStatuses, order.shipping?.days, order.shipping?.address.country);
  return isLate(estimate, now) && estimate?.kind === 'window' ? estimate.to : undefined;
};

const EVENTS = Object.entries(messagesJson.events) as [string, { when: string[]; text: Localized }][];
const RETURNS = messagesJson.returns as Record<string, Localized>;

export interface ByHand {
  /** What they get, in the language they ordered in. */
  text: string;
  locale: Locale;
  /** The same for whoever reads it here, when their language is another. */
  reading?: string;
  /** Opens WhatsApp with the text, addressed to them; missing without a phone number. */
  link?: string;
  /** Where they are told of this by themselves, when they are. */
  automatic?: string;
}

/** What the latest thing that happened to an order calls for telling its customer, in their language and in the reader's; nothing when they did it themselves. */
export function byHand(order: Order, reader?: Locale, now = new Date()): ByHand | undefined {
  const moved = [...(order.returns ?? [])].sort((a, b) => a.history.at(-1)!.at.localeCompare(b.history.at(-1)!.at)).at(-1);
  const locale = isLocale(order.locale) ? order.locale : DEFAULT_LOCALE;
  const event = lateBy(order, now) ? 'late' : EVENTS.find(([id, e]) => id !== 'late' && e.when.includes(order.status))?.[0];
  const said = moved ? RETURNS[moved.status] : EVENTS.find(([id]) => id === event)?.[1].text;
  if (!said) return undefined;
  const values: Record<string, string> = {
    shop: shop.name,
    order: orderNumber(order.orderId),
    link: orderLink(order, shop.url, locale),
  };
  const say = (language: Locale) => pick(said, language).replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');
  const text = say(locale);
  const phone = order.updates?.phone ?? order.shipping?.address.phone;
  const channel = !moved && order.updates && messageChannels().find((c) => c.id === order.updates!.channel);
  return { text, locale, ...(reader && reader !== locale ? { reading: say(reader) } : {}), ...(phone ? { link: whatsApp(text, phone) } : {}), ...(channel ? { automatic: pick(channel.label, reader ?? locale) } : {}) };
}
