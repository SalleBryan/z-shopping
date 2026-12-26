// Alerts in the local stand-in for `astro dev`. It follows
// infra/functions/alerts.py and alert_sender.py, but looks each time a page
// asks instead of every few minutes, and does not wait for the morning.
import { AccountError } from '@/lib/account';
import { cheapEnough, howMany, type Alert, type AlertRef, type AlertRequest } from '@/lib/alerts';
import { localAvailability } from '@/lib/local-backend';
import { catalogue, shape } from '@/lib/local-catalogue';
import { variantKey } from '@/lib/inventory';
import type { Localized } from '@/lib/i18n';
import rules from '@/data/alerts.json';

export const ALERTS_KEY = 'shop:local-alerts';
export interface LocalAlert extends Alert {
  channel: string;
  phone: string;
  locale: string;
}
/** One that was sent, with what its text is filled in with; the price in whole units. */
export interface SentAlert extends LocalAlert {
  sent: string;
  name: string;
  color?: Localized;
  now?: number;
}
export interface AlertStore {
  waiting: LocalAlert[];
  sent: SentAlert[];
}
const load = (): AlertStore => ({ waiting: [], sent: [], ...(JSON.parse(localStorage.getItem(ALERTS_KEY) ?? '{}') as Partial<AlertStore>) });
const save = (s: AlertStore) => localStorage.setItem(ALERTS_KEY, JSON.stringify(s));
const wait = () => new Promise((r) => setTimeout(r, 350));

/** Sends what is due: those who asked first before the others, a few for each piece. */
export async function look(): Promise<SentAlert[]> {
  const s = load();
  const ids = [...new Set(s.waiting.map((a) => a.product))];
  const { availability, products, closed } = await localAvailability(ids);
  if (closed) return s.sent;
  for (const id of ids) {
    const p = catalogue().find((x) => x.id === id);
    if (!p || products[id]?.hidden) continue;
    const { colors, sizes } = shape(id);
    const variants = colors.flatMap((c) => sizes.map((size) => variantKey(c.id, size)));
    if (variants.every((v) => (availability[id]?.[v] ?? 1) <= 0)) continue;
    const all = s.waiting.filter((a) => a.product === id).sort((a, b) => a.at.localeCompare(b.at));
    const due = [
      ...all.filter((a) => a.kind === 'price' && cheapEnough(a.price!, p.price * 100)),
      ...variants.flatMap((v) => {
        const those = all.filter((a) => a.variant === v);
        const told = s.sent.filter((a) => a.product === id && a.variant === v && Date.now() - Date.parse(a.sent) < rules.waveHours * 3_600_000).length;
        return those.slice(0, howMany(availability[id]?.[v], those.length, told));
      }),
    ];
    s.waiting = s.waiting.filter((a) => !due.includes(a));
    s.sent.push(...due.map((a): SentAlert => ({ ...a, sent: new Date().toISOString(), name: p.name, ...(a.variant ? { color: colors.find((c) => c.id === a.variant!.split('|')[0])!.label } : { now: p.price }) })));
  }
  save(s);
  return s.sent;
}

export async function ask({ product, channel, phone, locale, ...about }: AlertRequest): Promise<Alert | undefined> {
  await wait();
  const p = catalogue().find((x) => x.id === product);
  const { availability, products, closed } = await localAvailability([product]);
  if (closed) throw new AccountError('checkout.error.suspended');
  if (!p || products[product]?.hidden) throw new AccountError('alert.error.rejected');
  const variant = about.kind === 'back' ? variantKey(about.color, about.size) : undefined;
  if (variant && availability[product]?.[variant] !== 0) throw new AccountError('alert.error.back', availability);
  const s = load();
  const of = s.waiting.filter((a) => a.phone === phone);
  if (of.some((a) => a.product === product && a.kind === about.kind && a.variant === variant)) return;
  if (of.length >= rules.mostPerPhone) throw new AccountError('alert.error.many');
  const id = `${about.kind}#${variant ?? ''}#${crypto.randomUUID().slice(0, 16)}`;
  const alert: Alert = { product, id, key: crypto.randomUUID().slice(0, 22), kind: about.kind, ...(variant ? { variant } : { price: p.price * 100 }), at: new Date().toISOString() };
  save({ ...s, waiting: [...s.waiting, { ...alert, channel, phone, locale }] });
  return alert;
}
export async function mine(alerts: AlertRef[]) {
  await look();
  const { waiting } = load();
  return alerts.filter((a) => waiting.some((w) => w.product === a.product && w.id === a.id && w.key === a.key)).map(({ product, id }) => ({ product, id }));
}
export async function stop(alert: AlertRef) {
  await wait();
  const s = load();
  save({ ...s, waiting: s.waiting.filter((w) => w.id !== alert.id || w.product !== alert.product || w.key !== alert.key) });
}
/** For the shop's own pages: how many, never who. */
export function wanted(): Record<string, { back?: Record<string, number>; price?: Record<string, number> }> {
  const found: ReturnType<typeof wanted> = {};
  for (const { product, kind, variant, price } of load().waiting) {
    const of = ((found[product] ??= {})[kind] ??= {});
    const by = variant ?? String(price);
    of[by] = (of[by] ?? 0) + 1;
  }
  return found;
}
