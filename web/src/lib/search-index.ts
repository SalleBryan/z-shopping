// The catalogue the header search and the search page look through: the file
// built with the site first, then the same with the prices of right now, what
// is sold out, and without what the shop took off sale.
import { allGone, fetchAvailability, offSale } from '@/lib/inventory';
import { priceNow } from '@/stores/offers';

type Stocked = { id: string; price: number; sizes: string[]; colors: string[]; soldOut: boolean };

export async function loadIndex<T extends Stocked>(url: string, show: (entries: T[]) => void): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  const entries = (await res.json()) as T[];
  show(entries);
  const live = await fetchAvailability(entries.map((e) => e.id));
  if (live) show(entries.filter((e) => !offSale(live[e.id])).map((e) => ({ ...e, price: priceNow(e.id, e.price), soldOut: allGone(live[e.id], e.colors.length * e.sizes.length) })));
}
