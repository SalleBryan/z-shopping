// The catalogue the header search and the search page look through: the file
// built with the site first, then the same with what is sold out right now.
import { allGone, fetchAvailability } from '@/lib/inventory';

type Stocked = { id: string; sizes: string[]; colors: string[]; soldOut: boolean };

export async function loadIndex<T extends Stocked>(url: string, show: (entries: T[]) => void): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  const entries = (await res.json()) as T[];
  show(entries);
  const live = await fetchAvailability(entries.map((e) => e.id));
  if (live) show(entries.map((e) => ({ ...e, soldOut: allGone(live[e.id], e.colors.length * e.sizes.length) })));
}
