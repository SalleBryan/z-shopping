// What this shop's site says of itself, for the platform's overview of every
// shop (infra/functions/console.py reads it): that it answers, how it looks,
// and how many products it has on sale. All of it can be seen on the site.
import type { APIRoute } from 'astro';
import { getProducts } from '@/lib/catalog';
import { shop } from '@/lib/shop';
import { GET as emblem } from './favicon.svg';

export const GET: APIRoute = async (context) => {
  const [products, drawing] = await Promise.all([getProducts(), emblem(context)]);
  const status = { name: shop.name, themeSeed: shop.themeSeed, products: products.length, emblem: await drawing.text() };
  return new Response(JSON.stringify(status), { headers: { 'content-type': 'application/json' } });
};
