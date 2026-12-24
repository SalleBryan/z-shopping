// Small square photos per product id, for islands that list orders.
import { getImage } from 'astro:assets';
import { getAllProducts } from '@/lib/catalog';

let cache: Promise<Record<string, string>> | undefined;

export function getProductThumbs(): Promise<Record<string, string>> {
  cache ??= (async () => {
    const out: Record<string, string> = {};
    for (const { id, data } of await getAllProducts())
      out[id] = (await getImage({ src: data.images[0]!.src, width: 160, height: 160, fit: 'cover' })).src;
    return out;
  })();
  return cache;
}
