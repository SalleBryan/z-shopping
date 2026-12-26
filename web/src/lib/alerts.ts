// Alerts a shopper asks for on a product: one message when a colour and size is
// back, or when the price went down. The API keeps and sends them
// (infra/functions/alerts.py and alert_sender.py); this has what the pages say
// about it, by the same rules (src/data/alerts.json).
import rules from '@/data/alerts.json';
import { AccountError } from '@/lib/account';
import { callApi } from '@/lib/api';
import { backend, backendMode } from '@/lib/backend';
import { messageChannels, type Updates } from '@/lib/messages';

export type AlertKind = 'back' | 'price';
/** What came back for a new one. `key` is what can stop it, and is given only once. */
export interface Alert {
  product: string;
  id: string;
  key: string;
  kind: AlertKind;
  /** "colour|size", for one about a sold-out size. */
  variant?: string;
  /** The price it was asked at, in cents. */
  price?: number;
  at: string;
}
export type AlertRequest = Updates & { product: string; country: string; locale: string } & ({ kind: 'back'; color: string; size: string } | { kind: 'price' });
export type AlertRef = Pick<Alert, 'product' | 'id' | 'key'>;

export const { keptDays, perPiece, leastDrop } = rules;

/** Whether a price is far enough below the one they saw. */
export const cheapEnough = (asked: number, now: number) => now * 100 <= asked * (100 - rules.leastDrop);
/** The highest whole price they hear of. */
export const priceToTell = (asked: number) => Math.floor((asked * (100 - rules.leastDrop)) / 100);
/** How many more people are told that something is back; without `left` it is not counted, so there is enough. */
export const howMany = (left: number | undefined, asked: number, told: number) => (left === undefined ? asked : Math.max(0, Math.min(asked, left * rules.perPiece - told)));

/** Where to write to: none when the plan has no alerts, or no channel is switched on. */
export const alertChannels = () => messageChannels('alerts');

const post = <T>(what: object) => callApi<T>(`${backend.apiUrl}/alerts`, null, { method: 'POST', body: JSON.stringify(what) });
const local = () => import('@/lib/local-alerts');

/** The new alert, or nothing when that number waits for the same already. */
export async function askAlert(request: AlertRequest): Promise<Alert | undefined> {
  if (backendMode === 'off') throw new AccountError('auth.error.generic');
  if (backendMode === 'local') return (await local()).ask(request);
  return post<{ alert?: Alert }>({ do: 'ask', ...request }).then(
    ({ alert }) => alert,
    // In words about the alert, not about a bag.
    (e: unknown) => Promise.reject(e instanceof AccountError && e.key === 'checkout.error.rejected' ? new AccountError('alert.error.rejected') : e),
  );
}
/** Which of these still wait, by product and id; the others were told, or stopped. */
export async function stillWaiting(alerts: AlertRef[]): Promise<{ product: string; id: string }[]> {
  const refs = alerts.map(({ product, id, key }) => ({ product, id, key }));
  return backendMode === 'local' ? (await local()).mine(refs) : (await post<{ waiting: { product: string; id: string }[] }>({ do: 'mine', alerts: refs })).waiting;
}
export async function stopAlert({ product, id, key }: AlertRef): Promise<void> {
  const alert = { product, id, key };
  if (backendMode === 'local') return (await local()).stop(alert);
  await post({ do: 'stop', alert });
}

/** A number to show on screen: enough to know it again, not to read it over a shoulder. */
export const maskPhone = (phone: string) => `${phone.slice(0, 4)}\u00a0···\u00a0${phone.slice(-2)}`;

/** How many people wait for a product, of those the shop is told about. */
export const peopleIn = (asked: Record<string, number> | undefined) => Object.values(asked ?? {}).reduce((n, x) => n + x, 0);
/** Those told once these pieces are in: only of a colour and size that was sold out. */
export const toldOnceIn = (asked: Record<string, number> | undefined, was: Record<string, number | undefined>, now: Record<string, number | undefined>) =>
  Object.entries(asked ?? {}).reduce((n, [v, people]) => n + (was[v] !== undefined && was[v]! <= 0 && (now[v] === undefined || now[v]! > 0) ? howMany(now[v], people, 0) : 0), 0);
/** Who is told at a price, and the highest one that tells somebody. `asked` is by the price they saw, in cents. */
export function priceNews(asked: Record<string, number> | undefined, price: number) {
  const all = Object.entries(asked ?? {}).map(([cents, people]) => ({ asked: Number(cents) / 100, people }));
  return {
    people: all.reduce((n, a) => n + a.people, 0),
    told: all.reduce((n, a) => n + (cheapEnough(a.asked, price) ? a.people : 0), 0),
    from: all.length ? Math.max(...all.map((a) => priceToTell(a.asked))) : 0,
  };
}
