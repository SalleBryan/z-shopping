// How far each shop of the platform is, and whose turn it is. The platform's
// API gives the facts (infra/functions/console.py); what they add up to is
// decided here, and nowhere else.
import { drawEmblem } from '@/lib/emblem.mjs';
import { inviteEnds, quietDays, type Person, type Suspension } from '@/lib/staff';

export interface ShopFacts {
  id: string;
  name: string;
  url: string;
  locales: string[];
  country: string;
  currency: string;
  plan: string;
  themeSeed: string;
  /** Its site answers; only then is it known how many products are on sale, and which emblem it shows. */
  online: boolean;
  products?: number;
  emblem?: string;
  /** How many people work there, with those who have still to sign in. */
  team: number;
  /** Whoever came in as its owner, else whoever was asked last. */
  owner?: Pick<Person, 'name' | 'email' | 'status' | 'since' | 'known'>;
  /** When someone of its team was last here. */
  seen?: string;
  /** Until when the platform may see its orders. */
  support?: string;
  /** Features it was given on top of its plan. */
  extras?: string[];
  /** Of its terms, so that two people do not undo each other's change. */
  rev?: string;
  /** The platform stopped it from taking orders. */
  suspended?: Suspension;
  /** Its site was last built with another plan or state than it has now. */
  behind?: boolean;
}

const DAY = 86_400_000;

/** What takes a shop from its first file to its first customer, in the order it is usually done. */
export const stages = [
  { id: 'site', done: (s: ShopFacts) => s.online },
  { id: 'owner', done: (s: ShopFacts) => !!s.owner },
  { id: 'in', done: (s: ShopFacts) => s.owner?.status === 'active' },
  { id: 'sale', done: (s: ShopFacts) => !!s.products },
] as const;
export const isOpen = (s: ShopFacts) => !s.suspended && stages.every((x) => x.done(s));

/** For how many whole days nobody of its team has been here; nothing before its owner has come in. */
export const daysAway = (s: ShopFacts, now: Date) => (s.owner?.status === 'active' ? Math.floor((now.getTime() - Date.parse(s.seen ?? s.owner.since)) / DAY) : undefined);

/**
 * The one thing to do next, the most pressing first. `ours`: the platform does
 * it; the others are up to the shop's owner, or there is nothing left to do.
 */
export function nextFor(s: ShopFacts, now: Date): { id: 'suspended' | 'site' | 'owner' | 'again' | 'waiting' | 'quiet' | 'sale' | 'open'; ours: boolean } {
  // Whatever it was suspended for has to be settled first, which is the owner's part.
  if (s.suspended) return { id: 'suspended', ours: false };
  if (!s.online) return { id: 'site', ours: true };
  if (!s.owner) return { id: 'owner', ours: true };
  if (s.owner.status === 'invited') {
    const ends = inviteEnds(s.owner);
    return ends && ends < now ? { id: 'again', ours: true } : { id: 'waiting', ours: false };
  }
  if (daysAway(s, now)! >= quietDays) return { id: 'quiet', ours: true };
  return s.products ? { id: 'open', ours: false } : { id: 'sale', ours: false };
}

export const shopLists = ['all', 'todo', 'waiting', 'open'] as const;
export type ShopList = (typeof shopLists)[number];
export function inShopList(s: ShopFacts, list: ShopList, now: Date): boolean {
  if (list === 'all') return true;
  // A shop that has gone quiet is still open.
  if (list === 'open') return isOpen(s);
  const { id, ours } = nextFor(s, now);
  return list === 'todo' ? ours : !ours && id !== 'open';
}

/** Those that need the platform first, then those that wait for their owner, then the open ones. */
export function inOrder(shops: ShopFacts[], now: Date, intl: string): ShopFacts[] {
  const turn = (s: ShopFacts) => (inShopList(s, 'todo', now) ? 0 : inShopList(s, 'waiting', now) ? 1 : 2);
  return [...shops].sort((a, b) => turn(a) - turn(b) || a.name.localeCompare(b.name, intl));
}

/** A page of a shop's own site, in this language when it speaks it. */
export const pageOf = (s: ShopFacts, locale: string, path: string) => `${s.url.replace(/\/$/, '')}/${s.locales.includes(locale) ? locale : s.locales[0]}${path}`;

/** Its emblem as a picture, which cannot run anything; its first letters in a frame until its site shows one. */
export function emblemOf(s: ShopFacts): string {
  const letters = s.name
    .split(/[\s-]+/)
    .map((word) => word.charAt(0).toUpperCase())
    .join('')
    .slice(0, 2);
  return `data:image/svg+xml,${encodeURIComponent(s.emblem ?? drawEmblem({ frame: 'circle', ground: 'dark', metal: 'gold', letters }, s.themeSeed))}`;
}
