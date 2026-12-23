// One call to an API, with what it refuses turned into words the pages have.
import { AccountError } from '@/lib/account';
import type { Availability } from '@/lib/inventory';

export async function callApi<T>(url: string, token: string | undefined, init: RequestInit = {}): Promise<T> {
  if (!token) throw new AccountError('auth.error.signed-out');
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers } });
  if (res.status === 403) {
    const { code = 'staff' } = (await res.json().catch(() => ({}))) as { code?: string };
    throw new AccountError(`admin.error.${code}`);
  }
  if (res.status === 404) throw new AccountError('order.error.not-found');
  if (res.status === 400) throw new AccountError('checkout.error.rejected');
  if (res.status === 409) {
    const { code, availability } = (await res.json()) as { code?: string; availability?: Record<string, Availability> };
    const why: Record<string, string> = { unpaid: 'checkout.error.unpaid', return: 'return.error.changed', changed: 'admin.error.changed' };
    throw new AccountError(why[code ?? ''] ?? 'checkout.error.stock', availability);
  }
  if (res.status === 502) throw new AccountError('payment.error.provider');
  if (!res.ok) throw new AccountError('auth.error.generic');
  return (await res.json()) as T;
}
