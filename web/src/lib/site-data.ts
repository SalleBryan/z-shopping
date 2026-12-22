// Delivery methods and order statuses, straight from their data files. Shared by pages and islands, so this stays free of heavy imports: the
// files are validated at build time by siteDataSchemas in src/lib/catalog.ts.
import statusesJson from '@/data/order-statuses.json';
import type { Localized } from '@/lib/i18n';
import shippingJson from '@shop/shipping.json';

export interface ShippingMethod {
  id: string;
  icon: string;
  label: Localized;
  price: number;
  freeOver?: number;
  days: [number, number];
}

export interface OrderStatus {
  id: string;
  step: number;
  icon: string;
  label: Localized;
  note: Localized;
}

export const shippingMethods = shippingJson as unknown as ShippingMethod[];
export const orderStatuses: OrderStatus[] = statusesJson;

/** What a delivery method costs for a basket of this value. */
export const shippingPrice = (method: ShippingMethod, subtotal: number) =>
  method.freeOver !== undefined && subtotal >= method.freeOver ? 0 : method.price;

export const statusById = (id: string) => orderStatuses.find((s) => s.id === id);
