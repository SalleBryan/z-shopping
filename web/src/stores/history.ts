import { persistentAtom } from '@nanostores/persistent';

/**
 * Shopping history: the pieces the shopper looked at, newest first, kept in
 * this browser only. It can be switched off in the account, which also clears
 * it; nothing is recorded while it is off.
 */
export interface Viewed {
  id: string;
  /** ISO time of the latest view. */
  at: string;
  /** ISO time of the first view, and how many times it was looked at. */
  first?: string;
  count?: number;
}

const LIMIT = 24;
const ID = /^[a-z0-9-]{1,80}$/;

export const $history = persistentAtom<Viewed[]>('z-shopping:history:v1', [], {
  encode: JSON.stringify,
  decode: (raw) => {
    try {
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((x): x is Viewed => typeof x?.id === 'string' && ID.test(x.id) && typeof x.at === 'string').slice(0, LIMIT) : [];
    } catch {
      return [];
    }
  },
});

/** On unless the shopper switched it off. */
export const $historyOn = persistentAtom<boolean>('z-shopping:history:on', true, {
  encode: (v) => (v ? '1' : '0'),
  decode: (raw) => raw !== '0',
});

export function recordView(id: string) {
  if (!$historyOn.get() || !ID.test(id)) return;
  const now = new Date().toISOString();
  const before = $history.get().find((v) => v.id === id);
  const entry: Viewed = { id, at: now, first: before?.first ?? before?.at ?? now, count: (before?.count ?? 1) + (before ? 1 : 0) };
  $history.set([entry, ...$history.get().filter((v) => v.id !== id)].slice(0, LIMIT));
}

export function setHistoryOn(on: boolean) {
  $historyOn.set(on);
  if (!on) $history.set([]);
}

export const clearHistory = () => $history.set([]);
export const forgetView = (id: string) => $history.set($history.get().filter((v) => v.id !== id));
