import { persistentAtom } from '@nanostores/persistent';
import { computed } from 'nanostores';
import type { Localized } from '@/lib/i18n';
import { $offers, priceNow } from '@/stores/offers';

export interface FavoriteItem {
  id: string;
  name: Localized;
  brand: string;
  price: number;
  image: string;
  alt: Localized;
  /** Path without the language, e.g. /products/x/; the page adds its own language. */
  path: string;
}

const isLocalized = (v: unknown) => typeof v === 'string' || (!!v && typeof v === 'object');

function isFavorite(value: unknown): value is FavoriteItem {
  if (!value || typeof value !== 'object') return false;
  const f = value as Record<string, unknown>;
  return typeof f.id === 'string' && isLocalized(f.name) && typeof f.path === 'string' && typeof f.price === 'number';
}

// v2: names are per language and links carry no language.
export const $favorites = persistentAtom<FavoriteItem[]>('shop:favorites:v2', [], {
  encode: JSON.stringify,
  decode: (raw) => {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isFavorite) : [];
    } catch {
      return [];
    }
  },
});

export const $favoriteIds = computed($favorites, (items) => new Set(items.map((f) => f.id)));
export const $favoriteCount = computed($favorites, (items) => items.length);

$offers.listen((offers) => {
  const items = $favorites.get();
  if (items.some((f) => offers[f.id] && offers[f.id]!.price !== f.price)) $favorites.set(items.map((f) => ({ ...f, price: offers[f.id]?.price ?? f.price })));
});

/** Adds or removes the item; returns true when it is now a favourite. */
export function toggleFavorite(item: FavoriteItem): boolean {
  const items = $favorites.get();
  if (items.some((f) => f.id === item.id)) {
    $favorites.set(items.filter((f) => f.id !== item.id));
    return false;
  }
  $favorites.set([{ ...item, price: priceNow(item.id, item.price) }, ...items]);
  return true;
}
