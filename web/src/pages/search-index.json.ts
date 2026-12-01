import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import { getCollection } from 'astro:content';
import type { SearchEntry } from '@/components/islands/SearchView';

// A small static index the search page loads once.
export const GET: APIRoute = async () => {
  const products = await getCollection('products');
  const entries: SearchEntry[] = await Promise.all(
    products.map(async ({ data: p }) => {
      const cover = p.images[0]!;
      const image = await getImage({ src: cover.src, width: 480, height: 480, fit: 'cover' });
      return {
        id: p.id,
        name: p.name,
        brand: p.brand,
        category: p.category,
        price: p.price,
        ...(p.tag ? { tag: p.tag } : {}),
        image: image.src,
        alt: cover.alt,
        href: `/products/${p.id}/`,
      };
    }),
  );
  return new Response(JSON.stringify(entries), { headers: { 'content-type': 'application/json' } });
};
