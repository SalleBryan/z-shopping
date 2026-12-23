// Stock on the client. Pages are built with the shop's availability.json, its
// opening stock, and then ask the API what is left now. A product that is not
// listed is not counted and always available; so is an unlisted variant.
import { shop } from '@/lib/shop';
import { backend, backendMode } from '@/lib/backend';

/** Units left per "color|size" for the variants that are tracked. */
export type Availability = Record<string, number>;
export type StockState = 'in_stock' | 'low_stock' | 'out_of_stock';

export const variantKey = (color: string, size: string) => `${color}|${size}`;

export function variantStock(availability: Availability | undefined, color: string, size: string): { state: StockState; left?: number } {
  const left = availability?.[variantKey(color, size)];
  if (left === undefined) return { state: 'in_stock' };
  if (left <= 0) return { state: 'out_of_stock', left: 0 };
  if (left <= shop.lowStockThreshold) return { state: 'low_stock', left };
  return { state: 'in_stock', left };
}

/** Sold out only when every colour and size is tracked and at zero. */
export function isSoldOut(availability: Availability | undefined, colors: string[], sizes: string[]) {
  if (!availability) return false;
  return colors.every((c) => sizes.every((s) => variantStock(availability, c, s).state === 'out_of_stock'));
}

/** The same, knowing only how many variants there are. */
export const allGone = (availability: Availability | undefined, variants: number) => {
  const left = Object.values(availability ?? {});
  return left.length >= variants && left.every((n) => n <= 0);
};

/** As many products as the API gives at once. */
const PER_REQUEST = 100;

/**
 * Live stock for some products, or null to keep what the page was built with.
 * A product that is no longer counted comes back with nothing listed.
 */
export async function fetchAvailability(ids: string[]): Promise<Record<string, Availability> | null> {
  if (backendMode === 'off' || ids.length === 0) return null;
  try {
    if (backendMode === 'local') return await (await import('@/lib/local-backend')).localAvailability(ids);
    const parts = Array.from({ length: Math.ceil(ids.length / PER_REQUEST) }, (_, i) => ids.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST));
    const answers = await Promise.all(
      parts.map(async (part) => {
        const res = await fetch(`${backend.apiUrl}/availability?ids=${part.map(encodeURIComponent).join(',')}`);
        if (!res.ok) throw new Error(String(res.status));
        return ((await res.json()) as { availability: Record<string, Availability> }).availability;
      }),
    );
    return { ...Object.fromEntries(ids.map((id) => [id, {}])), ...Object.assign({}, ...answers) };
  } catch {
    return null;
  }
}
