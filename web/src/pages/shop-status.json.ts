// What this shop's site says of itself, for the platform's overview of every
// shop (infra/functions/console.py reads it): that it answers, how it looks,
// how many products it has on sale, and which version of the code, plan and
// state it was built with, so the platform can tell when it has followed a change. All of it can be seen on the site.
import type { APIRoute } from 'astro';
import { releases } from '@/data/releases.json';
import { getProducts } from '@/lib/catalog';
import { shop } from '@/lib/shop';
import { GET as emblem } from './favicon.svg';

export const GET: APIRoute = async (context) => {
  const [products, drawing] = await Promise.all([getProducts(), emblem(context)]);
  const status = { name: shop.name, themeSeed: shop.themeSeed, plan: shop.plan, suspended: !!shop.suspended, version: releases[0]!.id, products: products.length, emblem: await drawing.text() };
  return new Response(JSON.stringify(status), { headers: { 'content-type': 'application/json' } });
};
