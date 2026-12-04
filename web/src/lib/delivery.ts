// When an order should arrive. The window is the delivery method's working
// days (src/data/shipping.json), counted from the moment payment was
// confirmed (the first step after "awaiting payment" in order-statuses.json).
// Saturdays and Sundays are not working days. Nothing is promised for a
// cancelled order, and a delivered one shows when it arrived.
import type { Order } from '@/lib/account';

export interface StatusStep {
  id: string;
  step: number;
}

export type DeliveryEstimate =
  | { kind: 'window'; from: Date; to: Date; since: Date }
  | { kind: 'afterPayment'; from: number; to: number }
  | { kind: 'delivered'; at?: Date }
  | null;

/** The date `days` working days after `start`, skipping Saturdays and Sundays. */
export function addWorkingDays(start: Date, days: number): Date {
  const d = new Date(start);
  let left = days;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) left--;
  }
  return d;
}

export function deliveryEstimate(order: Pick<Order, 'status' | 'createdAt' | 'history'>, statuses: StatusStep[], days: [number, number] | undefined): DeliveryEstimate {
  const steps = statuses.filter((s) => s.step >= 0).sort((a, b) => a.step - b.step);
  const current = statuses.find((s) => s.id === order.status);
  if (!current || current.step < 0 || !steps.length) return null;
  const last = steps[steps.length - 1]!;
  const at = (id: string) => order.history?.find((h) => h.status === id)?.at;
  if (current.step === last.step) {
    const when = at(last.id);
    return { kind: 'delivered', ...(when ? { at: new Date(when) } : {}) };
  }
  if (!days) return null;
  if (current.step === steps[0]!.step) return { kind: 'afterPayment', from: days[0], to: days[1] };
  const paid = steps[1] && at(steps[1].id);
  const since = new Date(paid ?? order.createdAt);
  return { kind: 'window', from: addWorkingDays(since, days[0]), to: addWorkingDays(since, days[1]), since };
}
