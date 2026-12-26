// Promo codes in the local stand-in for `astro dev`. It follows
// infra/functions/promos.py.
import { countries as offsets } from '@/data/utc-offsets.json';
import { AccountError, type Order, type OrderLine } from '@/lib/account';
import { termsNow } from '@/lib/local-staff';
import { planIncludes } from '@/lib/plan';
import { cleanCode, limits, overBecause, promoState, shares, takenOff, type Promo, type PromoAction, type PromoTerms, type ShopPromo, type ShopPromos, type UsedPromo } from '@/lib/promos';
import { same } from '@/lib/same';
import { shop } from '@/lib/shop';

export const PROMOS_KEY = 'shop:local-promos';
export interface PromoStore {
  codes: ShopPromo[];
  /** How many orders of a person used one, by code. */
  used: Record<string, Record<string, number>>;
}
const load = (): PromoStore => ({ codes: [], used: {}, ...(JSON.parse(localStorage.getItem(PROMOS_KEY) ?? '{}') as Partial<PromoStore>) });
const save = (s: PromoStore) => localStorage.setItem(PROMOS_KEY, JSON.stringify(s));
export const dayHere = () => new Date(Date.now() + ((offsets as Record<string, number>)[shop.country] ?? 0) * 3_600_000).toISOString().slice(0, 10);
const inPlan = () => planIncludes(termsNow().plan, 'promos', shop.extras);

const told = ({ code, gives, value, atLeast, who, ends }: ShopPromo): Promo => ({ code, gives, ...(value ? { value } : {}), ...(atLeast ? { atLeast } : {}), who, ...(ends ? { ends } : {}) });
const refuse = (why: string, more?: { promo?: Promo; starts?: string }) => new AccountError(`promo.error.${why}`, undefined, more);

function read(code: string | undefined, s = load()): ShopPromo {
  const found = inPlan() ? s.codes.find((p) => p.code === code) : undefined;
  if (!found) throw refuse('unknown');
  const why = overBecause(found, dayHere());
  if (why) throw refuse(why === 'used' ? 'used' : 'ended');
  if (promoState(found, dayHere()) === 'soon') throw refuse('early', { starts: found.starts });
  return found;
}
export async function ask(code: string): Promise<Promo> {
  await new Promise((r) => setTimeout(r, 450));
  return told(read(code));
}

type Priced = { items: OrderLine[]; itemsCents: number; shippingCents: number };
/** What the code changes about an order, once it is saved with `count`. `before`: whether any of these people ordered already. */
export function use(typed: string, shown: number | undefined, { items, itemsCents, shippingCents }: Priced, people: string[], before: boolean) {
  const promo = read(cleanCode(typed));
  const terms = { promo: told(promo) };
  if (itemsCents < (promo.atLeast ?? 0) * 100) throw refuse('atLeast', terms);
  if (promo.who === 'new' && before) throw refuse('new');
  if (promo.who !== 'all' && people.some((p) => load().used[promo.code]?.[p])) throw refuse('once');
  const cents = takenOff(promo, itemsCents, shippingCents);
  if (shown !== cents) throw refuse('changed', terms);
  const parts = promo.gives === 'delivery' ? [] : shares(items.map((i) => i.unitPriceCents * i.quantity), cents);
  const used: UsedPromo = { code: promo.code, gives: promo.gives, cents };
  return { promo: used, items: items.map((i, n) => (parts[n] ? { ...i, offCents: parts[n] } : i)), shippingCents: promo.gives === 'delivery' ? 0 : shippingCents, totalCents: itemsCents + shippingCents - cents };
}
/** Counts one use of the code by this order, or gives it back (`n` is -1). */
export function count(order: Pick<Order, 'promo' | 'itemsCents'>, people: string[], n: 1 | -1) {
  if (!order.promo) return;
  const { code, cents, gives } = order.promo;
  const s = load();
  const found = s.codes.find((p) => p.code === code);
  if (!found) return;
  found.used += n;
  found.off += (n * cents) / 100;
  found.sold += (n * (order.itemsCents! - (gives === 'delivery' ? 0 : cents))) / 100;
  for (const p of people) (s.used[code] ??= {})[p] = (s.used[code]![p] ?? 0) + n;
  save(s);
}

export const every = (): ShopPromos => ({ promos: load().codes.sort((a, b) => b.changes.at(-1)!.at.localeCompare(a.changes.at(-1)!.at)), today: dayHere() });
const termsOf = ({ gives, value, atLeast, who, starts, ends, most }: PromoTerms) => Object.fromEntries(Object.entries({ gives, value: gives === 'delivery' ? undefined : value, atLeast, who, starts, ends, most }).filter(([, v]) => v !== undefined)) as Omit<PromoTerms, 'code'>;
export function change(action: PromoAction, by: string): ShopPromos {
  const s = load();
  const code = cleanCode(action.code);
  if (!code || (!inPlan() && action.do !== 'stop')) throw new AccountError('promos.error.rejected');
  const at = s.codes.findIndex((p) => p.code === code);
  const now = s.codes[at];
  const note = { at: new Date().toISOString(), by, what: action.do as 'make' };
  const rev = crypto.randomUUID().slice(0, 12);
  if (action.do === 'make') {
    if (now) throw refuse('taken');
    if (s.codes.length >= limits.codes) throw refuse('many');
    s.codes.push({ code, ...termsOf(action), rev, used: 0, off: 0, sold: 0, changes: [note] });
  } else if (!now) throw new AccountError('promos.error.changed');
  else if (action.do === 'delete') {
    if (now.used || now.sold) throw new AccountError('promos.error.changed');
    s.codes.splice(at, 1);
  } else {
    const { rev: old, used, off, sold, changes, stopped } = now;
    if (action.do === 'edit' && action.rev !== old) throw new AccountError('promos.error.changed');
    const terms = termsOf(action.do === 'edit' ? action : now);
    const stop = action.do === 'edit' ? stopped : action.do === 'stop';
    if (same(terms, termsOf(now)) && !!stop === !!stopped) return every();
    s.codes[at] = { code, ...terms, ...(stop ? { stopped: true } : {}), rev, used, off, sold, changes: [note, ...changes].slice(0, limits.historySize) };
  }
  save(s);
  return every();
}
