// How customers cancel their own orders. Follows infra/functions/cancel.py;
// `customerCancels` in src/data/admin.json says from which steps, and
// cancel.cases.json holds the examples both are tested with.
import adminJson from '@/data/admin.json';
import type { Order } from '@/lib/account';
import { moneyIn } from '@/lib/admin';

const { now, ask } = adminJson.customerCancels;
/** Time for a payment made in a page's last seconds to be known (holds.py). */
const GRACE_MS = 3 * 60_000;

/** `now`: at once, since nobody paid for it or packed it. `wait`: the same, once its open payment page has closed. `ask`: the shop does it, and gives back what was paid. */
export function cancelWay(order: Pick<Order, 'status' | 'history' | 'payment' | 'held'>, at = Date.now()): 'now' | 'wait' | 'ask' | undefined {
  const attempts = order.payment?.attempts ?? [];
  if (now.includes(order.status) && !moneyIn(order) && !order.held?.some((line) => line.packed)) {
    // Approved and on its way: it may be paid in a moment.
    if (attempts.some((a) => a.state === 'processing')) return undefined;
    return attempts.some((a) => a.state === 'open' && at < Date.parse(a.until ?? a.at) + GRACE_MS) ? 'wait' : 'now';
  }
  return ask.includes(order.status) ? 'ask' : undefined;
}
