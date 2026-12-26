import { persistentAtom } from '@nanostores/persistent';
import { AccountError } from '@/lib/account';
import { askPromo, promosOn, takenOff, type Promo } from '@/lib/promos';

const isPromo = (x: Partial<Promo> | null): x is Promo => !!x && typeof x.code === 'string' && typeof x.gives === 'string';

/** The promo code in this browser's bag, as the API last described it. */
export const $promo = persistentAtom<Promo | undefined>('shop:promo:v1', undefined, {
  encode: (x) => JSON.stringify(x ?? null),
  decode: (raw) => {
    try {
      const kept = JSON.parse(raw) as Partial<Promo> | null;
      return promosOn && isPromo(kept) ? kept : undefined;
    } catch {
      return undefined;
    }
  },
});

/** Puts a code in the bag, in place of the one there. */
export async function addPromo(typed: string): Promise<Promo> {
  const promo = await askPromo(typed);
  $promo.set(promo);
  return promo;
}
/** What a refusal says about the code in the bag: it works another way now, or not at all. */
export function heedRefusal(e: unknown) {
  if (!(e instanceof AccountError) || !e.key.startsWith('promo.error.') || e.key === 'promo.error.again') return;
  $promo.set(e.promo?.promo);
}

/** What the code does to this bag. `delivery` is missing until its price is known. All in whole units. */
export function promoOn(promo: Promo | undefined, subtotal: number, delivery?: number) {
  if (!promo) return { off: 0, short: 0, offDelivery: false };
  const short = Math.max(0, (promo.atLeast ?? 0) - subtotal);
  const offDelivery = promo.gives === 'delivery';
  return { off: short ? 0 : takenOff(promo, Math.round(subtotal * 100), Math.round((delivery ?? 0) * 100)) / 100, short, offDelivery };
}
