// Per-product facts the account dashboard needs for orders it only learns
// about in the browser: category, brand and a large photo for the hero panel.
import { getImage } from 'astro:assets';
import { getAllProducts } from '@/lib/catalog';
import type { Localized } from '@/lib/i18n';

export interface Piece {
  category: string;
  brand: string;
  /** A large photo for the account hero, about 900px wide. */
  image: string;
  name: Localized;
  /** Whole base-currency units. */
  price: number;
}

let cache: Promise<Record<string, Piece>> | undefined;

export function getPieces(): Promise<Record<string, Piece>> {
  cache ??= (async () => {
    const out: Record<string, Piece> = {};
    for (const { id, data } of await getAllProducts())
      out[id] = {
        category: data.category,
        brand: data.brand,
        name: data.name,
        price: data.price,
        image: (await getImage({ src: data.images[0]!.src, width: 900 })).src,
      };
    return out;
  })();
  return cache;
}
