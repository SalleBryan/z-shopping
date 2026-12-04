// One round flag per country (circle-flags, MIT), written as static files at
// /flags/<code>.svg so pickers load only the flags that scroll into view.
import type { APIRoute, GetStaticPaths } from 'astro';
import circleFlags from '@iconify-json/circle-flags/icons.json';
import { COUNTRIES } from '@/lib/market';

type IconSet = { icons: Record<string, { body: string }>; aliases?: Record<string, { parent: string }>; width?: number; height?: number };
const set = circleFlags as IconSet;

const body = (code: string): string | undefined => {
  const id = code.toLowerCase();
  return set.icons[id]?.body ?? (set.aliases?.[id] ? set.icons[set.aliases[id]!.parent]?.body : undefined);
};

export const getStaticPaths = (() => COUNTRIES.filter((c) => body(c)).map((c) => ({ params: { code: c.toLowerCase() } }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ params }) =>
  new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${set.width ?? 512} ${set.height ?? 512}">${body(params.code!)}</svg>`, {
    headers: { 'Content-Type': 'image/svg+xml' },
  });
