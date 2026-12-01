import { persistentAtom } from '@nanostores/persistent';
import { computed } from 'nanostores';

export interface FavoriteItem {
  id: string;
  name: string;
  brand: string;
  price: number;
  image: string;
  alt: string;
  href: string;
}

function isFavorite(value: unknown): value is FavoriteItem {
  if (!value || typeof value !== 'object') return false;
  const f = value as Record<string, unknown>;
  return typeof f.id === 'string' && typeof f.name === 'string' && typeof f.href === 'string' && typeof f.price === 'number';
}

export const $favorites = persistentAtom<FavoriteItem[]>('z-shopping:favorites', [], {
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

/** Adds or removes the item; returns true when it is now a favourite. */
export function toggleFavorite(item: FavoriteItem): boolean {
  const items = $favorites.get();
  if (items.some((f) => f.id === item.id)) {
    $favorites.set(items.filter((f) => f.id !== item.id));
    return false;
  }
  $favorites.set([item, ...items]);
  return true;
}
