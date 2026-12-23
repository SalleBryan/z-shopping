// The shop's opening stock for the local stand-in backend, which counts down
// from it. Served at /__dev/stock.json on the dev server only.
import type { APIRoute } from 'astro';
import { getAvailability } from '@/lib/catalog';

export const GET: APIRoute = async () => new Response(JSON.stringify(await getAvailability()), { headers: { 'content-type': 'application/json' } });
