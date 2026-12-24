import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import type { ImageMetadata } from 'astro';
import productsFile from '@shop/products.json?raw';

// The library every shop can use, and the shop's own folder.
const files = import.meta.glob<ImageMetadata>(['/src/assets/products/**/*.{webp,jpg,jpeg,png,avif}', '@shop/assets/**/*.{webp,jpg,jpeg,png,avif}'], { import: 'default' });
/** Names are written from the shop's folder: ./assets/ is its own, ../../assets/ the library. */
const load = (name: string) => files[Object.keys(files).find((path) => path.endsWith(name.replace(/^(\.\.?\/)+/, '/')))!]!();

/** Where to see each photo of the shop's own files, by the name products.json has for it: the product editor shows them (src/components/islands/AdminPiece.tsx). */
export const GET: APIRoute = async () => {
  const names = new Set((JSON.parse(productsFile) as { images: { src: string }[] }[]).flatMap((p) => p.images.map((i) => i.src)));
  const out = await Promise.all(
    [...names].map(async (name) => {
      const src = await load(name);
      return [name, (await getImage({ src, width: 480, height: 480, fit: 'cover' })).src] as const;
    }),
  );
  return new Response(JSON.stringify(Object.fromEntries(out)), { headers: { 'content-type': 'application/json' } });
};
