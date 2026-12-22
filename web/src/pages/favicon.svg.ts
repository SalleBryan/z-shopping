// The browser tab icon: the shop's emblem.
import type { APIRoute } from 'astro';
import { emblemFile } from '@/lib/logo';

export const GET: APIRoute = () => new Response(emblemFile, { headers: { 'content-type': 'image/svg+xml' } });
