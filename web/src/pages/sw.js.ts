// The service worker (src/scripts/worker.js) with this shop's languages and
// this build's name, so that browsers fetch the pages they keep again after
// each build.
import type { APIRoute } from 'astro';
import source from '@/scripts/worker.js?raw';
import { workerSource } from '@/lib/connection';

export const GET: APIRoute = () => new Response(workerSource(source, new Date().toISOString().replace(/\D/g, '')), { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
