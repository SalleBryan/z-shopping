import { persistentAtom } from '@nanostores/persistent';
import type { Order } from '@/lib/account';

/**
 * Orders placed without an account, newest first, kept in this browser only.
 * The key is what opens one (infra/functions/guest.py): it came with the order,
 * or in the link of a message. One found again by its number and phone has a
 * key that opens less, and never takes the place of the full one.
 */
export interface GuestOrder {
  id: string;
  key: string;
  /** Opened by its number and phone. */
  found?: boolean;
}

const LIMIT = 20;
const ID = /^[0-9]{8}T[0-9]{6}-[0-9a-f]{12}$/;
const KEY = /^[A-Za-z0-9_-]{28}$/;

export const $guestOrders = persistentAtom<GuestOrder[]>('shop:guest-orders:v1', [], {
  encode: JSON.stringify,
  decode: (raw) => {
    try {
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((x): x is GuestOrder => ID.test(x?.id) && KEY.test(x.key)).slice(0, LIMIT) : [];
    } catch {
      return [];
    }
  },
});

/** The one in the address of this page, until the order it opens is there. */
let linked: GuestOrder | undefined;

/** The key in a link to an order, which sits after the # so it is never part of an address sent anywhere. */
export function keyIn(url: { search: string; hash: string }): GuestOrder | undefined {
  const id = new URLSearchParams(url.search).get('id') ?? '';
  const key = new URLSearchParams(url.hash.slice(1)).get('k') ?? '';
  return ID.test(id) && KEY.test(key) ? { id, key } : undefined;
}
export const readLink = () => void (linked = keyIn(location));

export const guestKey = (id: string): string | undefined => (linked?.id === id ? linked.key : $guestOrders.get().find((o) => o.id === id)?.key);

/** Keeps an order that was placed or opened here, and takes its key out of the address. */
export function keepGuestOrder(order: Pick<Order, 'orderId' | 'guest'>) {
  const { orderId: id, guest } = order;
  if (!guest?.key) return;
  const all = $guestOrders.get();
  const had = all.find((o) => o.id === id);
  if (!had || (!guest.found && had.key !== guest.key)) {
    const kept = { id, key: guest.key, ...(guest.found ? { found: true } : {}) };
    // An order's id starts with its time.
    $guestOrders.set([kept, ...all.filter((o) => o.id !== id)].sort((a, b) => b.id.localeCompare(a.id)).slice(0, LIMIT));
  }
  if (linked?.id === id) {
    linked = undefined;
    history.replaceState(history.state, '', location.pathname + location.search);
  }
}

export const forgetGuestOrder = (id: string) => $guestOrders.set($guestOrders.get().filter((o) => o.id !== id));

/** The link that opens an order anywhere. */
export const orderLink = (order: Pick<Order, 'orderId' | 'guest'>, site: string, locale: string) =>
  `${site.replace(/\/$/, '')}/${locale}/account/order/?id=${encodeURIComponent(order.orderId)}${order.guest?.key ? `#k=${order.guest.key}` : order.guest ? '&guest=1' : ''}`;
