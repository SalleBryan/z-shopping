// The country each time zone is in, as a small script the head loads before
// the one that settles the shopper's market (src/scripts/head-init.mjs). Kept
// out of the pages themselves so it is downloaded once.
import type { APIRoute } from 'astro';
import { zonesScript } from '@/scripts/head-init.mjs';

export const GET: APIRoute = () => new Response(zonesScript, { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
