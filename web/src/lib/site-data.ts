// Order statuses, straight from their data file. Shared by pages and islands,
// so this stays free of heavy imports: the file is validated at build time by
// siteDataSchemas in src/lib/catalog.ts.
import statusesJson from '@/data/order-statuses.json';
import type { Localized } from '@/lib/i18n';

export interface OrderStatus {
  id: string;
  step: number;
  icon: string;
  label: Localized;
  note: Localized;
}

export const orderStatuses: OrderStatus[] = statusesJson;

/** The steps an order goes through, one of each: of two at the same step (paid online, or to be paid on delivery), the one this order took. */
export function orderSteps(history: { status: string }[] = []): OrderStatus[] {
  const took = (s: OrderStatus) => history.some((h) => h.status === s.id);
  const steps = new Map<number, OrderStatus>();
  for (const s of orderStatuses) if (s.step >= 0 && (!steps.has(s.step) || took(s))) steps.set(s.step, s);
  return [...steps.values()].sort((a, b) => a.step - b.step);
}

/** Short, readable order number: the start of the id's random part. */
export const orderNumber = (id: string) => id.split('-').pop()!.slice(0, 8).toUpperCase();

export const statusById = (id: string) => orderStatuses.find((s) => s.id === id);
