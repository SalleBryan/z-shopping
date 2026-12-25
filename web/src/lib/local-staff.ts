// The local stand-in's record of who runs the shop, apart from its customers
// (src/lib/local-backend.ts), as on AWS. Used only by `astro dev`.
import { AccountError } from '@/lib/account';
import type { ShopFacts } from '@/lib/shops';
import { cans, platformRole, roleById, type Person, type TeamChange, type WorkPlace } from '@/lib/staff';

export const STAFF_KEY = 'shop:local-staff';
/** Without a hash of a password they chose, LOCAL_CODE is their password. */
export type LocalPerson = Person & { hash?: string; twoStep?: boolean };
export interface StaffStore {
  signedIn: string | null;
  people: LocalPerson[];
  log: TeamChange[];
  support?: string;
  /** Someone who works for the platform, not for this shop. */
  platform?: { person: string; name: string; email: string };
  /** The platform's other shops, for its overview. */
  shops?: ShopFacts[];
  /** The other shops whoever is signed in works in. */
  elsewhere?: WorkPlace[];
  /** Between the password and what comes after it. */
  waiting?: string;
}

export const loadStaff = (): StaffStore => ({ signedIn: null, people: [], log: [], ...(JSON.parse(localStorage.getItem(STAFF_KEY) ?? '{}') as Partial<StaffStore>) });
export const saveStaff = (s: StaffStore) => localStorage.setItem(STAFF_KEY, JSON.stringify(s));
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
