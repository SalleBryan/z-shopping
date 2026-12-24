// The shop's places in the local stand-in for `astro dev`; it follows
// infra/functions/places.py and the list in stockroom.py.
import { AccountError } from '@/lib/account';
import { hasFeature } from '@/lib/plan';
import { MAIN, ONE_PLACE, placeName, placesMost, wrongPlaces, type PlaceDraft, type Places } from '@/lib/places';

export const PLACES_KEY = 'shop:local-places';
export const loadPlaces = (): Places => ({ list: ONE_PLACE, ...(JSON.parse(localStorage.getItem(PLACES_KEY) ?? '{}') as Partial<Places>) });
export const placeList = () => loadPlaces().list;

/** `empty`: whether a place has nothing in it and nothing on its way. */
export async function savePlaces(asked: PlaceDraft[], rev: string | undefined, by: string, empty: (id: string) => Promise<boolean>): Promise<Places> {
  const now = loadPlaces();
  if (now.rev !== rev || asked.some((p) => p.id && !now.list.some((x) => x.id === p.id))) throw new AccountError('places.error.changed');
  const { names, sends } = wrongPlaces(asked);
  if (Object.keys(names).length || !sends || asked.length > placesMost || asked.some((p) => p.name.trim().length > placeName) || !asked.some((p) => p.id === MAIN)) throw new AccountError('places.error.rejected');
  if (asked.length > Math.max(1, now.list.length) && !hasFeature('warehouses')) throw new AccountError('admin.error.plan');
  const closed = now.list.filter((p) => !asked.some((x) => x.id === p.id));
  for (const p of closed) if (!(await empty(p.id))) throw new AccountError('places.error.full');
  const added = asked.filter((p) => !p.id).map((p) => p.name.trim());
  const saved: Places = {
    list: asked.map(({ id, name, kind, sends }) => ({ id: id ?? crypto.randomUUID().slice(0, 8), name: name.trim().replace(/\s+/g, ' '), kind, sends })),
    rev: crypto.randomUUID(),
    changed: { at: new Date().toISOString(), by, ...(added.length ? { added } : {}), ...(closed.length ? { closed: closed.map((p) => p.name) } : {}) },
  };
  localStorage.setItem(PLACES_KEY, JSON.stringify(saved));
  return saved;
}
