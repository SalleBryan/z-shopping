// What the courier's page asks the shop, with the secret from its link
// (infra/functions/handover.py): what to deliver, then whether the customer's
// code is right. No account is needed, so this stays apart from account.ts.
import type { OrderLine } from '@/lib/account';
import type { Address } from '@/lib/address';
import { backend, backendMode } from '@/lib/backend';
import type { OrderPayment } from '@/lib/payments';

export interface HandoverRequest {
  token: string;
  code?: string;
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
    }
  | { orderId: string; status: 'DELIVERED'; deliveredAt: string };

export type CourierProblem = 'gone' | 'wrong' | 'locked' | 'offline' | 'generic';
export class CourierError extends Error {
  constructor(
    public readonly problem: CourierProblem,
    public readonly triesLeft?: number,
  ) {
    super(problem);
  }
}

export async function handover(request: HandoverRequest): Promise<Parcel> {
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
    const { code, triesLeft } = (await res.json()) as { code: 'wrong' | 'locked'; triesLeft: number };
    throw new CourierError(code, triesLeft);
  }
  throw new CourierError('generic');
}
