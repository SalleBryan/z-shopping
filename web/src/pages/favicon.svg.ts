// The browser tab icon: the shop's emblem. A tab shows the file alone, so a
// picture in it is written into the file.
import type { APIRoute } from 'astro';
import { emblemFile } from '@/lib/logo';
import { shop } from '@/lib/shop';
import { sentPhoto } from '../../products.mjs';

/** Sharp in a tab, and in a list of bookmarks. */
const SIDE = 128;

export const GET: APIRoute = async () => {
  const picture = shop.emblem && 'photo' in shop.emblem ? await sentPhoto(shop.emblem.photo, SIDE) : undefined;
  const file = picture ? emblemFile.replace(/href="[^"]*"/, `href="data:image/webp;base64,${picture.toString('base64')}"`) : emblemFile;
  return new Response(file, { headers: { 'content-type': 'image/svg+xml' } });
};
