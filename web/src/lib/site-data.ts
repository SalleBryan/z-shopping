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

export const statusById = (id: string) => orderStatuses.find((s) => s.id === id);
