// When an order should arrive. The window is the working days promised when it
// was placed (from the shop's shipping.json), counted from the moment payment was
// confirmed (the first step after "awaiting payment" in order-statuses.json).
// The weekend is that of the country it goes to. Nothing is promised for a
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

type WeekInfo = { weekend: number[] };
/** Days off in a country, 0 being Sunday; Saturday and Sunday where the browser cannot tell. */
export function weekendOf(country?: string): number[] {
  try {
    const locale = new Intl.Locale(`und-${country}`) as Intl.Locale & { getWeekInfo?: () => WeekInfo; weekInfo?: WeekInfo };
    const info = locale.getWeekInfo?.() ?? locale.weekInfo;
    if (info?.weekend.length) return info.weekend.map((d) => d % 7);
  } catch {
    // An unknown country has the usual weekend.
  }
  return [6, 0];
}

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
