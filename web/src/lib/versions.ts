// Which shop runs on which version of the platform, and what to do next to
// bring them all to the newest. The versions are in data/releases.json; the
// platform's API follows the same rules (infra/functions/versions.py).
import type { I18n, Localized } from '@/lib/i18n';
import { PLANS, planIncludes, type Feature } from '@/lib/plan';
import { isOpen, type ShopFacts } from '@/lib/shops';

export interface ReleaseNote {
  icon: string;
  /** Who will notice it. */
  for: 'customers' | 'team';
  /** Only shops whose plan has this get it. */
  feature?: Feature;
  text: Localized;
}
/** `id`: its day, with .2 and so on for more in one day. */
export interface Release {
  id: string;
  notes: ReleaseNote[];
}
/** The versions there are, newest first, and every shop. `byItself`: updates run without anyone's computer. */
export interface Versions {
  releases: Release[];
  byItself: boolean;
  shops: ShopFacts[];
}
export type VersionsAction = { do: 'update'; shops: string[]; to: string } | { do: 'again' | 'back'; shop: string };

const UNDER_WAY = ['asked', 'working', 'done'];
export const underWay = (s: ShopFacts) => UNDER_WAY.includes(s.update?.state ?? '');
/** Where a shop stands: an update that is not finished, else whether it has `to`. */
export const standing = (s: ShopFacts, to: string) => s.update?.state ?? (s.version === to ? 'has' : 'behind');
/** One that is still being set up starts on the newest anyway. */
export const canUpdate = (s: ShopFacts, to: string) => !s.setup && !!s.url && s.version !== to && !underWay(s);

/**
 * The shop to try a version on: one whose site answers, so that the result can
 * be looked at. Best is one without customers yet, then an open one; one that
 * is suspended shows a closed door. Among those, the one with the fewest products.
 */
export function suggested(shops: ShopFacts[], to: string, intl: string): { shop: ShopFacts; why: 'new' | 'few' | 'only' } | undefined {
  const can = shops.filter((s) => s.online && canUpdate(s, to));
  const turn = (s: ShopFacts) => (s.suspended ? 2 : isOpen(s) ? 1 : 0);
  const [first] = [...can].sort((a, b) => turn(a) - turn(b) || (a.products ?? 0) - (b.products ?? 0) || a.name.localeCompare(b.name, intl));
  return first && { shop: first, why: can.length === 1 ? 'only' : turn(first) ? 'few' : 'new' };
}

/**
 * How far bringing `to` to everyone is.
 * - try: no shop has it, and none was asked to; - trying, stopped: that one shop
 * - rest: at least one has it, others can follow; - spreading: they are at it
 * - halted: one of them stopped, and there are others that did not get it
 * - left: only those whose update stopped are without it; - done: every shop has it
 */
export function rollout(shops: ShopFacts[], to: string) {
  const ready = shops.filter((s) => !s.setup);
  const has = ready.filter((s) => standing(s, to) === 'has');
  const at = ready.filter((s) => s.update?.to === to && underWay(s));
  const stopped = ready.filter((s) => s.update?.to === to && s.update.state === 'stuck');
  /** Shops that can follow, once it was tried; what stopped is tried again on its own. */
  const rest = ready.filter((s) => canUpdate(s, to) && s.update?.state !== 'stuck');
  // As the server sees it: its site says so, whatever else is still going on.
  const tried = ready.some((s) => s.version === to);
  const trial = tried ? undefined : (at[0] ?? stopped[0]);
  const phase = has.length === ready.length ? 'done' : !tried ? (at.length ? 'trying' : stopped.length ? 'stopped' : 'try') : at.length ? 'spreading' : !rest.length ? 'left' : stopped.length ? 'halted' : 'rest';
  return { phase, tried, trial, has, at, stopped, rest, all: ready.length, waiting: shops.length - ready.length } as const;
}
export type Rollout = ReturnType<typeof rollout>;

/** The versions a shop does not have yet, newest first; nothing is known of one whose site does not say. */
export function missing(s: ShopFacts, releases: Release[]): Release[] | undefined {
  const at = releases.findIndex((r) => r.id === s.version);
  return at < 0 ? undefined : releases.slice(0, at);
}
/** What will be noticed in a shop: only what its plan has. */
export const gains = (s: ShopFacts, from: Release[]) => from.flatMap((r) => r.notes).filter((n) => !n.feature || planIncludes(s.plan, n.feature, s.extras));
/** The first plan that has something, when not every plan does. */
export const planOf = (note: ReleaseNote) => (note.feature && !planIncludes(PLANS[0]!, note.feature) ? PLANS.find((p) => planIncludes(p, note.feature!)) : undefined);

export const versionLists = ['all', 'without', 'has'] as const;
export type VersionList = (typeof versionLists)[number];
export const inVersionList = (s: ShopFacts, list: VersionList, to: string) => list === 'all' || (standing(s, to) === 'has') === (list === 'has');
/** What stopped comes first; the others stay where they are while they change. */
export function byName(shops: ShopFacts[], intl: string) {
  const stopped = (s: ShopFacts) => Number(s.update?.state !== 'stuck');
  return shops.filter((s) => !s.setup).sort((a, b) => stopped(a) - stopped(b) || a.name.localeCompare(b.name, intl));
}

/** A version is called by its day: "24 Dec 2026", and the second of that day "24 Dec 2026 (2)". */
export function versionName(id: string, { date }: Pick<I18n, 'date'>) {
  const [day, nth] = id.split('.');
  // Noon, so that it is the same day everywhere.
  return date(`${day}T12:00:00`) + (nth ? ` (${nth})` : '');
}
