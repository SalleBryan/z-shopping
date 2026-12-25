// What an order's printed document may say. It is a receipt only once the
// money is in: online when the provider confirmed it, on delivery when the
// parcel was handed over. Until then it is an order summary, so nobody can
// pass an unpaid order off as proof of payment.
import type { Order } from '@/lib/account';
import { paymentMethod, wholeOf, type FirstPart, type OrderPayment } from '@/lib/payments';
import { statusById } from '@/lib/site-data';

/** A sum in whole units of its currency. */
export interface Sum {
  amount: number;
  currency: string;
}

export interface Receipt {
  state: 'paid' | 'due' | 'unpaid' | 'cancelled';
  /** What was paid, or is to be paid, in the money it is paid in. */
  sum: Sum;
  /** One of the ways to pay (payment-methods.json), once one is picked. */
  method?: string;
  /** When the money came in. */
  paidAt?: string;
  /** The payment company's own number for it. */
  reference?: string;
  /** Of an order paid in two parts: what came in before it left. `sum` is what is still due, or both together once both are in. */
  first?: Sum & { method: string; at?: string };
  /** And what the courier collected. */
  rest?: Sum;
  /** What was given back since, for the pieces that were returned. */
  refunds?: (Sum & { at: string })[];
}

/** The same for an order whose customer paid a part before it left, and the courier the rest. */
function inTwoParts(order: Order, payment: OrderPayment, part: FirstPart, step: number, known: Pick<Receipt, 'refunds' | 'method' | 'sum'>, at: (status: string) => string | undefined): Receipt {
  const both = wholeOf(payment);
  const whole = both ? { amount: Number(both), currency: payment.currency } : { amount: order.totalCents / 100, currency: order.currency };
  const paid = { amount: Number(part.amount), currency: part.currency };
  const came = at('CONFIRMED');
  const reference = payment.attempts?.find((a) => a.state === 'paid')?.id;
  const first = came ? { first: { ...paid, method: part.method, at: came }, ...(reference ? { reference } : {}) } : {};
  if (step < 0) return { state: 'cancelled', ...known, sum: came ? paid : whole, ...first, ...(came ? { method: part.method } : {}) };
  if (step === 0) return { state: 'unpaid', ...known, sum: whole };
  if (order.status !== 'DELIVERED') return { state: 'due', ...known, ...first };
  const paidAt = payment.paidAt ?? at('DELIVERED');
  return { state: 'paid', ...known, sum: whole, ...first, rest: known.sum, ...(paidAt ? { paidAt } : {}) };
}

export function receiptOf(order: Order): Receipt {
  const { payment } = order;
  const at = (status: string) => order.history?.findLast((h) => h.status === status)?.at;
  const sum = payment ? { amount: Number(payment.amount), currency: payment.currency } : { amount: order.totalCents / 100, currency: order.currency };
  const refunds = (order.returns ?? []).flatMap((r) =>
    r.status === 'REFUNDED' && r.refund ? [{ amount: Number(r.refund.amount), currency: r.refund.currency, at: r.history.at(-1)!.at }] : [],
  );
  const known = { sum, ...(refunds.length ? { refunds } : {}), ...(payment ? { method: payment.method } : {}) };
  const step = statusById(order.status)?.step ?? 0;
  if (payment?.first) return inTwoParts(order, payment, payment.first, step, known, at);

  if (step < 0) return { state: 'cancelled', ...known };
  if (step === 0) return { state: 'unpaid', ...known };
  const onDelivery = payment ? !paymentMethod(payment.method)?.online : !at('PAID');
  if (onDelivery && order.status !== 'DELIVERED') return { state: 'due', ...known };
  const paidAt = onDelivery ? (payment?.paidAt ?? at('DELIVERED')) : at('PAID');
  const reference = onDelivery ? undefined : payment?.attempts?.find((a) => a.state === 'paid')?.id;
  return { state: 'paid', ...known, ...(paidAt ? { paidAt } : {}), ...(reference ? { reference } : {}) };
}
