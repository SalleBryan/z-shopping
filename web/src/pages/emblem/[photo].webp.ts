// The picture in the shop's emblem, when it chose its own logo: small enough
// for every page, and named after the photo, so a browser keeps it until the
// shop changes it.
import type { APIRoute, GetStaticPaths } from 'astro';
import { shop } from '@/lib/shop';
import { sentPhoto } from '../../../products.mjs';

/** Sharp on the largest place an emblem has, on any screen. */
const SIDE = 384;

export const getStaticPaths = (() => (shop.emblem && 'photo' in shop.emblem ? [{ params: { photo: shop.emblem.photo } }] : [])) satisfies GetStaticPaths;
export const GET: APIRoute = async ({ params }) => new Response(new Uint8Array((await sentPhoto(params.photo!, SIDE)) ?? []), { headers: { 'content-type': 'image/webp' } });
