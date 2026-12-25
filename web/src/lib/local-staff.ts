// The local stand-in's record of who runs the shop, apart from its customers
// (src/lib/local-backend.ts), as on AWS. Used only by `astro dev`.
import { AccountError } from '@/lib/account';
import type { ShopFacts } from '@/lib/shops';
import type { Release } from '@/lib/versions';
import { shop } from '@/lib/shop';
import { cans, platformRole, roleById, type Person, type Suspension, type TeamChange, type WorkPlace } from '@/lib/staff';

export const STAFF_KEY = 'shop:local-staff';
/** Without a hash of a password they chose, LOCAL_CODE is their password. */
export type LocalPerson = Person & { hash?: string; twoStep?: boolean };
export interface LocalRun extends Pick<ShopFacts, 'version' | 'update' | 'before'> {
  since?: number;
  /** Its next update stops half way, to see what that looks like. */
  stops?: boolean;
}
export interface StaffStore {
  signedIn: string | null;
  people: LocalPerson[];
  log: TeamChange[];
  support?: string;
  /** Someone who works for the platform, not for this shop. */
  platform?: { person: string; name: string; email: string };
  /** What the platform settled with this shop, once it changed something (infra/functions/terms.py). */
  terms?: { plan?: string; suspended?: Suspension };
  /** The platform's other shops, for its overview, and what it did there. */
  shops?: ShopFacts[];
  logs?: Record<string, TeamChange[]>;
  /** When each shop made here was asked for. */
  made?: Record<string, string>;
  /** Invented versions of the platform, and which each shop runs on. An update moves along from when it was asked for. */
  releases?: Release[];
  runs?: Record<string, LocalRun>;
  /** The other shops whoever is signed in works in. */
  elsewhere?: WorkPlace[];
  /** Between the password and what comes after it. */
  waiting?: string;
}

export const loadStaff = (): StaffStore => ({ signedIn: null, people: [], log: [], ...(JSON.parse(localStorage.getItem(STAFF_KEY) ?? '{}') as Partial<StaffStore>) });
export const saveStaff = (s: StaffStore) => localStorage.setItem(STAFF_KEY, JSON.stringify(s));
export const termsNow = (s = loadStaff()) => ({ plan: s.terms?.plan ?? shop.plan, ...(s.terms?.suspended ? { suspended: s.terms.suspended } : {}) });
export const visiting = (s: StaffStore) => (s.support ?? '') > new Date().toISOString();

/** Follows enter() in infra/functions/staff.py. */
export function enter(permission?: string) {
  const s = loadStaff();
  if (!s.signedIn) throw new AccountError('auth.error.signed-out');
  const found = s.people.find((p) => p.person === s.signedIn);
  const ours = s.platform?.person === s.signedIn ? s.platform : undefined;
  if (!found && !ours) throw new AccountError('admin.error.staff');
  const can = found ? cans(found.role, found.extra) : [...platformRole.can, ...(visiting(s) ? platformRole.visiting : [])];
  const place = found && roleById(found.role)?.onePlace ? found.place : undefined;
  if (permission && !can.includes(permission)) throw new AccountError('admin.error.role');
  return { s, who: (found ?? ours)!, place, can, platform: !found };
}
