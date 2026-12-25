// What the shop's staff changed since these pages were built: the price of a
// product now, and whether it is still on sale. It comes with every answer
// about stock (src/lib/inventory.ts), so a page that is open follows a change
// without a request of its own.
import { atom } from 'nanostores';
import { shop } from '@/lib/shop';

export interface Offer {
  price: number;
  hidden?: boolean;
}
export const $offers = atom<Record<string, Offer>>({});

export function noteOffers(newer: Record<string, Offer> | undefined) {
  if (newer && Object.keys(newer).length) $offers.set({ ...$offers.get(), ...newer });
}

/** Whether the shop takes no orders for now: as it was built, until an answer about stock says how it is. */
export const $closed = atom(!!shop.suspended);

export const priceNow = (id: string, built: number) => $offers.get()[id]?.price ?? built;
