// When an order should arrive. The window is the working days promised when it
// was placed (from the shop's shipping.json), counted from the moment payment was
// confirmed (the first step after "awaiting payment" in order-statuses.json).
// The weekend is that of the country it goes to (src/data/weekends.json). The
// API tells customers about a late order by the same rule
// (infra/functions/message_rules.py). Nothing is promised for a
// cancelled order, and a delivered one shows when it arrived.
import { lateHour } from '@/data/messages.json';
import { countries as weekends } from '@/data/weekends.json';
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

/** Days off in a country, 0 being Sunday. */
export const weekendOf = (country = ''): number[] => (weekends as Record<string, number[]>)[country] ?? [6, 0];

/** The date `days` working days after `start`, skipping weekends. */
export function addWorkingDays(start: Date, days: number, weekend = [6, 0]): Date {
  const d = new Date(start);
  let left = days;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    if (!weekend.includes(d.getDay())) left--;
  }
  return d;
}

export function deliveryEstimate(order: Pick<Order, 'status' | 'createdAt' | 'history'>, statuses: StatusStep[], days: [number, number] | undefined, country?: string): DeliveryEstimate {
  const steps = statuses.filter((s) => s.step >= 0).sort((a, b) => a.step - b.step);
  const current = statuses.find((s) => s.id === order.status);
  if (!current || current.step < 0 || !steps.length) return null;
  const last = steps[steps.length - 1]!;
  const at = (step: number) => order.history?.find((h) => statuses.find((s) => s.id === h.status)?.step === step)?.at;
  if (current.step === last.step) {
    const when = at(last.step);
    return { kind: 'delivered', ...(when ? { at: new Date(when) } : {}) };
  }
  if (!days) return null;
  if (current.step === steps[0]!.step) return { kind: 'afterPayment', from: days[0], to: days[1] };
  // Paid, or confirmed when it is paid on delivery.
  const paid = steps[1] && at(steps.find((s) => s.step > steps[0]!.step)!.step);
  const since = new Date(paid ?? order.createdAt);
  const weekend = weekendOf(country);
  return { kind: 'window', from: addWorkingDays(since, days[0], weekend), to: addWorkingDays(since, days[1], weekend), since };
}

/** Whether an order still under way has missed the last day promised, from `lateHour` the day after. */
export const isLate = (estimate: DeliveryEstimate, now = new Date()): boolean =>
  estimate?.kind === 'window' && now >= new Date(estimate.to.getFullYear(), estimate.to.getMonth(), estimate.to.getDate() + 1, lateHour);
