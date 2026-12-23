// Which of the shop's published settings this build shows, so that the console
// can tell when a change has reached the shop.
import type { APIRoute } from 'astro';
import version from 'virtual:settings-version';

export const GET: APIRoute = () => new Response(JSON.stringify({ version }), { headers: { 'content-type': 'application/json' } });
