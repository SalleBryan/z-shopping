// What the courier's page asks the shop, with the secret from its link
// (infra/functions/handover.py): what to deliver, then whether the customer's
// code is right. No account is needed, so this stays apart from account.ts.
import type { OrderLine } from '@/lib/account';
import type { Address } from '@/lib/address';
import adminJson from '@/data/admin.json';
import { backend, backendMode } from '@/lib/backend';
import type { Localized } from '@/lib/i18n';
import type { OrderPayment } from '@/lib/payments';
import type { HeldLine } from '@/lib/places';
import { shop } from '@/lib/shop';

export interface HandoverRequest {
  token: string;
  code?: string;
  /** Why it could not be delivered: one of `courierProblems`. */
  problem?: string;
}

/** What a courier can say when a parcel is not delivered. */
export interface NotDelivered {
  id: string;
  /** Only for a parcel paid at the door. */
  cash?: boolean;
  /** The reason to cancel the shop is offered first. */
  cancel?: string;
  label: Localized;
}
export const courierProblems: NotDelivered[] = adminJson.courier.problems;
export const REFRESH_MS = adminJson.courier.refreshSeconds * 1000;
/** Pieces to collect in one of the shop's places; an empty name is the shop itself. */
export interface Part {
  place: string;
  name: string;
  items: Pick<HeldLine, 'productId' | 'color' | 'size' | 'quantity'>[];
}

export type Parcel =
  | {
      orderId: string;
      status: 'SHIPPED';
      address: Address;
      items: Omit<OrderLine, 'unitPriceCents'>[];
      triesLeft: number;
      /** What to take from the customer; missing when it is already paid. */
      collect?: Pick<OrderPayment, 'amount' | 'currency'>;
      /** Where to collect it, in a shop with several places. */
      parts?: Part[];
      /** What the shop was told last. */
      problem?: { why: string; at: string };
    }
  | { orderId: string; status: 'DELIVERED'; deliveredAt: string };

export type CourierProblem = 'gone' | 'cancelled' | 'wrong' | 'locked' | 'offline' | 'generic';
export class CourierError extends Error {
  constructor(
    public readonly problem: CourierProblem,
    public readonly triesLeft?: number,
  ) {
    super(problem);
  }
}

export async function handover(request: HandoverRequest): Promise<Parcel> {
  if (backendMode === 'local' && !navigator.onLine) throw new CourierError('offline');
  if (backendMode === 'local') return (await import('@/lib/local-backend')).localHandover(request);
  if (backendMode === 'off') throw new CourierError('gone');
  let res: Response;
  try {
    res = await fetch(`${backend.apiUrl}/handover`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) });
  } catch {
    throw new CourierError('offline');
  }
  if (res.ok) return (await res.json()) as Parcel;
  if (res.status === 404) throw new CourierError('gone');
  if (res.status === 409) {
    const { code, triesLeft } = (await res.json()) as { code: 'wrong' | 'locked' | 'cancelled'; triesLeft?: number };
    throw new CourierError(code, triesLeft);
  }
  throw new CourierError('generic');
}

// A parcel stays on the courier's phone until it is delivered, so that the
// address and the phone number are there without a connection too.
const KEY = 'shop:courier:v1';
type Kept = Record<string, { at: string; parcel: Parcel }>;

/** What is still kept, without what is older than the courier's link can be. */
function all(now = Date.now()): Kept {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept;
    return Object.fromEntries(Object.entries(kept).filter(([, k]) => now - Date.parse(k.at) < shop.handover.days * 86_400_000));
  } catch {
    return {};
  }
}
export const keptParcel = (token: string, now = Date.now()): Kept[string] | undefined => all(now)[token];
/** Keeps a parcel as it is now; one that is not on its way any more is forgotten. */
export function keepParcel(token: string, parcel?: Parcel, now = Date.now()) {
  const { [token]: _, ...rest } = all(now);
  const kept = parcel?.status === 'SHIPPED' ? { ...rest, [token]: { at: new Date(now).toISOString(), parcel } } : rest;
  try {
    if (Object.keys(kept).length) localStorage.setItem(KEY, JSON.stringify(kept));
    else localStorage.removeItem(KEY);
  } catch {}
}
