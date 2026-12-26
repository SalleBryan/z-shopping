import { persistentAtom } from '@nanostores/persistent';
import { keptDays, stillWaiting, stopAlert, type Alert, type AlertKind } from '@/lib/alerts';
import type { Localized } from '@/lib/i18n';

/**
 * The alerts asked for in this browser, newest first, with what is needed to
 * show them and the key that stops each one (infra/functions/alerts.py). One
 * whose message was sent leaves the list as soon as the API says so.
 */
export interface KeptAlert extends Alert {
  channel: string;
  phone: string;
  name: Localized;
  brand: string;
  image: string;
  /** Without the language. */
  path: string;
  /** For one about a sold-out size. */
  colorLabel?: Localized;
  size?: string;
}

const LIMIT = 60;
const isKept = (x: Partial<KeptAlert> | undefined): x is KeptAlert =>
  !!x && [x.product, x.id, x.key, x.kind, x.at, x.phone, x.path].every((v) => typeof v === 'string') && !!x.name && Date.now() - Date.parse(x.at!) < keptDays * 86_400_000;

export const $alerts = persistentAtom<KeptAlert[]>('shop:alerts:v1', [], {
  encode: JSON.stringify,
  decode: (raw) => {
    try {
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v.filter(isKept).slice(0, LIMIT) : [];
    } catch {
      return [];
    }
  },
});

export const alertFor = (all: KeptAlert[], product: string, kind: AlertKind, variant?: string) => all.find((a) => a.product === product && a.kind === kind && a.variant === variant);
export const keepAlert = (alert: KeptAlert) => $alerts.set([alert, ...$alerts.get().filter((a) => a.product !== alert.product || a.id !== alert.id)].slice(0, LIMIT));
const drop = (gone: (a: KeptAlert) => boolean) => $alerts.set($alerts.get().filter((a) => !gone(a)));

export async function forgetAlert(alert: KeptAlert) {
  await stopAlert(alert);
  drop((a) => a.product === alert.product && a.id === alert.id);
}
/** Takes those out that were told since; without a connection they stay as they are. */
export async function refreshAlerts(product?: string) {
  const asked = $alerts.get().filter((a) => !product || a.product === product);
  if (!asked.length) return;
  const waiting = await stillWaiting(asked).catch(() => undefined);
  if (!waiting) return;
  const left = new Set(waiting.map((a) => `${a.product} ${a.id}`));
  if (left.size < asked.length) drop((a) => asked.includes(a) && !left.has(`${a.product} ${a.id}`));
}
