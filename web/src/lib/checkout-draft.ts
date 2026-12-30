// What was filled in at checkout, kept while its tab is open, so a reload, a
// change of language or a look back at the bag does not empty the form. It is
// never sent anywhere, and goes when the order is placed or on signing out.
import type { Address } from '@/lib/address';

export const STEPS = ['address', 'method', 'review'] as const;
export type Step = (typeof STEPS)[number];

export interface CheckoutDraft {
  /** The account it was filled in with; nothing: without one. */
  of?: string;
  locale: string;
  step: Step;
  address: Address;
  editing: boolean;
  saveAddress: boolean;
  method: string;
  payBy: string;
  payFirst: string;
  updates?: { channel: string; phone: string };
}

const KEY = 'shop:checkout:v1';
const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Reads a draft as it was kept; anything else is no draft. */
export function readDraft(raw: string | null): CheckoutDraft | undefined {
  try {
    const d = JSON.parse(raw ?? 'null') as Partial<CheckoutDraft> | null;
    if (!d || typeof d !== 'object' || !d.address || typeof d.address !== 'object') return undefined;
    if (!STEPS.includes(d.step as Step) || Object.values(d.address).some((v) => typeof v !== 'string')) return undefined;
    if (typeof d.address.name !== 'string' || typeof d.address.country !== 'string') return undefined;
    const u = d.updates;
    return {
      ...(typeof d.of === 'string' ? { of: d.of } : {}),
      locale: text(d.locale), step: d.step!, address: d.address, editing: d.editing !== false, saveAddress: d.saveAddress !== false,
      method: text(d.method), payBy: text(d.payBy), payFirst: text(d.payFirst),
      ...(u && typeof u.channel === 'string' && typeof u.phone === 'string' ? { updates: { channel: u.channel, phone: u.phone } } : {}),
    };
  } catch {
    return undefined;
  }
}

/**
 * The draft that is this person's. What was filled in before signing in still
 * is, unless the account has an address of its own.
 */
export function draftFor(draft: CheckoutDraft | undefined, account: { email: string } | null, hasAddress: boolean) {
  if (!draft) return undefined;
  if (draft.of !== undefined) return account && draft.of === account.email ? draft : undefined;
  return account && hasAddress ? undefined : draft;
}

export const keptDraft = () => {
  try {
    return readDraft(sessionStorage.getItem(KEY));
  } catch {
    return undefined;
  }
};
export function keepDraft(draft: CheckoutDraft) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(draft));
  } catch {}
}
export function dropDraft() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}
