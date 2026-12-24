import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import type { ImageMetadata } from 'astro';
import homeFile from '@shop/home.json?raw';
import productsFile from '@shop/products.json?raw';

// The library every shop can use, and the shop's own folder.
const files = import.meta.glob<ImageMetadata>(['/src/assets/{products,editorial}/**/*.{webp,jpg,jpeg,png,avif}', '@shop/assets/**/*.{webp,jpg,jpeg,png,avif}'], { import: 'default' });
/** Names are written from the shop's folder: ./assets/ is its own, ../../assets/ the library. */
const load = (name: string) => files[Object.keys(files).find((path) => path.endsWith(name.replace(/^(\.\.?\/)+/, '/')))!]!();

/** Wide enough for the picture of the home page, the largest place that shows one, and light enough for a phone to load many. */
const WIDTH = 480;

/** Where to see each photo of the shop's own files, by the name products.json or home.json has for it: the pages where staff change them show them. */
export const GET: APIRoute = async () => {
  const names = new Set((JSON.parse(productsFile) as { images: { src: string }[] }[]).flatMap((p) => p.images.map((i) => i.src)));
  const { cover, tiles } = JSON.parse(homeFile) as Record<'cover', { image: { src: string } }> & Record<'tiles', { image: { src: string } }[]>;
  for (const { image } of [cover, ...tiles]) names.add(image.src);
  const out = await Promise.all(
    [...names].map(async (name) => {
      const src = await load(name);
      return [name, (await getImage({ src, width: Math.min(WIDTH, src.width) })).src] as const;
    }),
  );
  return new Response(JSON.stringify(Object.fromEntries(out)), { headers: { 'content-type': 'application/json' } });
};
