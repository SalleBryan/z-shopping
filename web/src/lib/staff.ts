// Who runs a shop, and what each of them may do: the roles are in
// src/data/staff.json, which the APIs check too (infra/functions/staff.py);
// staff.cases.json holds the examples both are tested with. This only decides
// what the pages offer. Whether something is allowed is decided by the APIs.
import staffJson from '@/data/staff.json';
import type { OrderAction } from '@/lib/admin';
import type { Localized } from '@/lib/i18n';
import { hasFeature } from '@/lib/plan';

export interface Permission {
  id: string;
  icon: string;
  label: Localized;
}
export interface Role {
  id: string;
  icon: string;
  /** What it always may, and what an owner can add for one person. */
  can: string[];
  may: string[];
  /** Cannot be used without a second step at sign-in. */
  twoStep?: boolean;
  /** Someone with it can be kept to one place of the shop (src/lib/places.ts). */
  onePlace?: boolean;
  label: Localized;
  text: Localized;
}
/** Someone who works in a shop, or was asked to. */
export interface Person {
  person: string;
  name: string;
  email: string;
  role: string;
  extra?: string[];
  /** The one place they work in; nothing: everywhere. */
  place?: string;
  status: 'invited' | 'active';
  /** When they were invited, or first signed in. */
  since: string;
  seen?: string;
  /** Had an account already, so keeps their password. */
  known?: boolean;
}
export interface TeamChange {
  id: string;
  at: string;
  what: 'invite' | 'resend' | 'join' | 'change' | 'remove' | 'support' | 'supportEnd' | 'create' | 'plan' | 'suspend' | 'reopen' | 'update' | 'updateBack';
  /** Who did it; missing for someone coming in by themselves. */
  by?: string;
  platform?: boolean;
  about?: string;
  role?: string;
  was?: string;
  days?: number;
  /** What the platform settled: the plan and the one before it, or why it suspended the shop. */
  plan?: string;
  planWas?: string;
  why?: string;
  /** The version it was asked to take. */
  to?: string;
}
/** Since when, and for which of `suspendFor` in staff.json, the shop takes no orders. */
export interface Suspension {
  since: string;
  why: string;
}
export interface Team {
  people: Person[];
  /** Newest first. */
  log: TeamChange[];
  /** Until when the platform's support may see the orders. */
  support?: string;
  /** After an invitation: they already had an account. */
  known?: boolean;
}
export interface WorkPlace {
  id: string;
  name: string;
  url: string;
  role: string;
  can: string[];
  place?: string;
  suspended?: Suspension;
}
export interface Me {
  id: string;
  name: string;
  email: string;
  shops: WorkPlace[];
  /** Has to set up a second step before anything else. */
  twoStep?: boolean;
}

export const roles: Role[] = staffJson.roles;
export const permissions: Permission[] = staffJson.permissions;
export const platformRole = staffJson.platform;
export const { suspendFor } = platformRole;
/** How many minutes setting up a new shop usually takes. */
export const setupMinutes = platformRole.setup.minutes;
export const suspendedFor = (why: string | undefined) => suspendFor.find((r) => r.id === why);
export const { supportDays, inviteDays, quietDays, logSize, invitation } = staffJson;
export const roleById = (id: string | undefined) => roles.find((r) => r.id === id);
export const roleLabel = (id: string | undefined): Localized => (id === 'platform' ? platformRole.label : (roleById(id)?.label ?? ''));

/** What a role may do, with what was added for one person. */
export function cans(role: string, extra: string[] = []): string[] {
  const found = roleById(role);
  return found ? [...found.can, ...extra.filter((e) => found.may.includes(e))] : [];
}

/** The permission a step of an order takes. Saying that money came in or was given back is one of its own. */
export const needed = (action: OrderAction, paid: boolean) => (action.do === 'refund' || action.do === 'cash' || (action.do === 'cancel' && paid) || (action.do === 'return' && action.status === 'REFUNDED') ? 'orders.refund' : 'orders.handle');

/** The pages of the console, for whoever has one of `needs`, in a shop whose plan has `feature`. `icon` and `iconOn` (this page) are for the bar on phones. */
export const consolePages = [
  { id: 'shops', path: '/admin/shops/', label: 'shops.title', icon: 'storefront-outline-rounded', iconOn: 'storefront-rounded', needs: ['shops.view'] },
  { id: 'updates', path: '/admin/updates/', label: 'console.updates', icon: 'deployed-code-update-outline-rounded', iconOn: 'deployed-code-update-rounded', needs: ['shops.view'] },
  { id: 'orders', path: '/admin/', label: 'admin.orders', icon: 'package-2-outline-rounded', iconOn: 'package-2-rounded', needs: ['orders.view'] },
  { id: 'summary', path: '/admin/summary/', label: 'summary.title', icon: 'finance-rounded', iconOn: 'finance-rounded', needs: ['money.view'], feature: 'summary', under: 'orders' },
  { id: 'products', path: '/admin/products/', label: 'products.title', icon: 'sell-outline-rounded', iconOn: 'sell-rounded', needs: ['products.edit'] },
  { id: 'promos', path: '/admin/promos/', label: 'promos.title', icon: 'confirmation-number-outline-rounded', iconOn: 'confirmation-number-rounded', needs: ['products.edit'], feature: 'promos', under: 'products' },
  { id: 'stock', path: '/admin/stock/', label: 'stock.title', icon: 'inventory-2-outline-rounded', iconOn: 'inventory-2-rounded', needs: ['stock.edit'] },
  { id: 'settings', path: '/admin/settings/', label: 'settings.title', icon: 'tune-rounded', iconOn: 'tune-rounded', needs: ['settings.edit'] },
  { id: 'team', path: '/admin/team/', label: 'team.title', icon: 'group-outline-rounded', iconOn: 'group-rounded', needs: ['team.manage', 'team.first'] },
] as const;
type Page = (typeof consolePages)[number];
export type ConsolePage = Page['id'];
/** The page it is opened from on a phone, whose bar has no room for it. */
export const under = (p: Page): ConsolePage | undefined => ('under' in p ? p.under : undefined);
export const pagesFor = (can: string[]) => consolePages.filter((p) => p.needs.some((n) => can.includes(n)) && (!('feature' in p) || hasFeature(p.feature)));

/** When a first password stops working; nothing to run out for someone who kept theirs. */
export const inviteEnds = (person: Pick<Person, 'status' | 'since' | 'known'>) =>
  person.status === 'invited' && !person.known ? new Date(Date.parse(person.since) + inviteDays * 86_400_000) : undefined;

/** An owner who could lose their phone, or leave, with nobody to let them back in. */
export const onlyOwner = (people: Person[]) => people.filter((p) => p.role === 'owner').length === 1;
