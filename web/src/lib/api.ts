// One call to an API, with what it refuses turned into words the pages have.
import { AccountError } from '@/lib/account';
import type { Availability } from '@/lib/inventory';
import type { Promo } from '@/lib/promos';
import { $closed, noteOffers, type Offer } from '@/stores/offers';

/** `token`: null for what is open to everyone. */
export async function callApi<T>(url: string, token: string | undefined | null, init: RequestInit = {}): Promise<T> {
  if (token === undefined || token === '') throw new AccountError('auth.error.signed-out');
  const res = await fetch(url, { ...init, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...init.headers } }).catch(() => {
    throw new AccountError('connection.error');
  });
  if (res.status === 403) {
    const { code = 'staff' } = (await res.json().catch(() => ({}))) as { code?: string };
    throw new AccountError(`admin.error.${code}`);
  }
  if (res.status === 404) throw new AccountError('order.error.not-found');
  if (res.status === 400) throw new AccountError('checkout.error.rejected');
  if (res.status === 409) {
    const { code, availability, products, why: because, promo, starts } = (await res.json()) as { code?: string; availability?: Record<string, Availability>; products?: Record<string, Offer>; why?: string; promo?: Promo; starts?: string };
    if (code === 'promo') throw new AccountError(`promo.error.${because}`, undefined, { promo, starts });
    // The bag takes up the prices the order was refused for.
    noteOffers(products);
    if (code === 'suspended') $closed.set(true);
    const why: Record<string, string> = { unpaid: 'checkout.error.unpaid', account: 'checkout.error.account', suspended: 'checkout.error.suspended', return: 'return.error.changed', cancel: 'order.cancel.error', changed: 'admin.error.changed', price: 'checkout.error.price', delivery: 'checkout.error.delivery', full: 'places.error.full', taken: 'newShop.error.taken', back: 'alert.error.back', many: 'alert.error.many' };
    throw new AccountError(why[code ?? ''] ?? 'checkout.error.stock', availability);
  }
  if (res.status === 502) throw new AccountError('payment.error.provider');
  if (!res.ok) throw new AccountError('auth.error.generic');
  return (await res.json()) as T;
}
