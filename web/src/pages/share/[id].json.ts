// What the picture of a product that people share is made of (ShareCard.tsx): a
// file of its own, read when someone makes one, so the product's page stays light.
import type { APIRoute, GetStaticPaths, InferGetStaticPropsType } from 'astro';
import { getImage } from 'astro:assets';
import { getAllProducts, getBrandMap, getCategory } from '@/lib/catalog';
import { cardPhotoWidth, type CardFacts } from '@/lib/share-card';

export const getStaticPaths = (async () => (await getAllProducts()).map((product) => ({ params: { id: product.id }, props: { p: product.data } }))) satisfies GetStaticPaths;

export const GET: APIRoute<InferGetStaticPropsType<typeof getStaticPaths>> = async ({ props: { p } }) => {
  const brand = (await getBrandMap()).get(p.brand)!;
  // The shop's own name stands at the top already: what the piece is says more.
  const kind = (await getCategory(p.category)).subcategories.find((s) => s.id === p.subcategory)!.label;
  const facts: CardFacts = {
    name: p.name,
    kicker: brand.house ? kind : brand.name,
    ...(p.tag ? { tag: p.tag } : {}),
    colors: p.colors.map((c) => c.id),
    sizes: p.sizes,
    photos: await Promise.all(
      p.images.map(async ({ src, alt, color }) => ({
        src: (await getImage({ src, width: Math.min(cardPhotoWidth, src.width) })).src,
        thumb: (await getImage({ src, width: 144, height: 144, fit: 'cover' })).src,
        alt,
        ...(color ? { color } : {}),
      })),
    ),
  };
  return new Response(JSON.stringify(facts), { headers: { 'content-type': 'application/json' } });
};
