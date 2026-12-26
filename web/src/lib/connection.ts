// What the site does on a slow, costly or lost connection. The rules are in
// src/data/connection.json; src/scripts/worker.js and src/scripts/head-init.mjs
// follow the same ones.
import rules from '@/data/connection.json';
import { shop } from '@/lib/shop';

export const SAVER_KEY = 'shop:saver';

/** Whether pages should be light: as the shopper chose, or as their phone or connection asks. */
export function wantsLight(choice: string | null, connection: { saveData?: boolean; effectiveType?: string } | undefined) {
  if (choice === 'on' || choice === 'off') return choice === 'on';
  return !!connection?.saveData || rules.saver.connections.includes(connection?.effectiveType ?? '');
}

/** The width that photos claim, in the page's pixels, to be as wide on the screen as the rules say. */
export const lightWidth = (density: number) => `${Math.ceil(rules.saver.photoPixels / Math.max(1, density || 1))}px`;

/** The worker's file for this shop and this build. */
export const workerSource = (source: string, build: string) => {
  const { worker, waitSeconds, keep, always, never } = rules;
  return source.replace('__RULES__;', `${JSON.stringify({ build, locales: shop.locales.map((l) => l.id), worker, waitSeconds, keep, always, never })};`);
};

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const ATTEMPT_KEY = 'shop:attempt';

/**
 * What to send with an order, so that sending it again after the connection
 * dropped cannot order twice: the same for the same order, for a while. Only
 * a hash of the order is kept, not the address in it.
 */
export async function attemptFor(order: object, now = Date.now()): Promise<string> {
  const of = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(order)))));
  try {
    const last = JSON.parse(localStorage.getItem(ATTEMPT_KEY) ?? 'null') as { id: string; of: string; at: number } | null;
    if (last?.of === of && now - last.at < rules.attemptMinutes * 60_000) return last.id;
  } catch {}
  const id = hex(crypto.getRandomValues(new Uint8Array(16)));
  try {
    localStorage.setItem(ATTEMPT_KEY, JSON.stringify({ id, of, at: now }));
  } catch {}
  return id;
}
/** Once the order is known to be taken, the next one like it is a new one. */
export function attemptOver() {
  try {
    localStorage.removeItem(ATTEMPT_KEY);
  } catch {}
}
