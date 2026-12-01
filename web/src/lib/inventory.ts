// Stock on the client. Today it comes from src/data/availability.json, a
// snapshot the inventory service will produce; when PUBLIC_LIVE_STOCK is set,
// islands refresh it from the API. A product that is not listed is not
// tracked yet and counts as available; so does an unlisted variant.
import { settings } from '@/lib/site-data';
import { backend } from '@/lib/backend';

/** Units left per "color|size" for the variants that are tracked. */
export type Availability = Record<string, number>;
export type StockState = 'in_stock' | 'low_stock' | 'out_of_stock';

export const variantKey = (color: string, size: string) => `${color}|${size}`;

export function variantStock(availability: Availability | undefined, color: string, size: string): { state: StockState; left?: number } {
  const left = availability?.[variantKey(color, size)];
  if (left === undefined) return { state: 'in_stock' };
  if (left <= 0) return { state: 'out_of_stock', left: 0 };
  if (left <= settings.lowStockThreshold) return { state: 'low_stock', left };
  return { state: 'in_stock', left };
}

/** Sold out only when every colour and size is tracked and at zero. */
export function isSoldOut(availability: Availability | undefined, colors: string[], sizes: string[]) {
  if (!availability) return false;
  return colors.every((c) => sizes.every((s) => variantStock(availability, c, s).state === 'out_of_stock'));
}

/** Live stock for some products, or null to keep the build-time snapshot. */
export async function fetchAvailability(ids: string[]): Promise<Record<string, Availability> | null> {
  if (!backend.liveStock || !backend.apiUrl || ids.length === 0) return null;
  try {
    const res = await fetch(`${backend.apiUrl}/availability?ids=${ids.map(encodeURIComponent).join(',')}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { availability?: Record<string, Availability> };
    return body.availability ?? null;
  } catch {
    return null;
  }
}
