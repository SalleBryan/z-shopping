// Invented shoppers for the dev preview. Each one is a ready-made state for
// the local stand-in backend, the cart and the header session, so any page can
// be opened signed in or out without anyone typing a password.
// Only src/dev/persona-switch.ts imports this, and that runs on the dev server only.
import type { Order } from '@/lib/account';
import type { Address } from '@/lib/address';
import { shop } from '@/lib/shop';

const KEYS = {
  backend: 'shop:local-backend',
  session: 'shop:session',
  cart: 'shop:cart:v2',
  favorites: 'shop:favorites:v2',
  history: 'shop:history:v1',
  historyOn: 'shop:history:on',
};

export interface PersonaSeed {
  label: string;
  note: string;
  signedIn: boolean;
}

export const PERSONAS: Record<string, PersonaSeed> = {
  guest: { label: 'Guest', note: 'Signed out, empty cart', signedIn: false },
  shopper: { label: 'Returning shopper', note: 'Signed in, cart, saved address, orders at every stage', signedIn: true },
  new: { label: 'New account', note: 'Signed in, nothing yet', signedIn: true },
  owner: { label: 'Shop owner', note: 'Runs the shop, with orders at every stage from several customers', signedIn: true },
  opening: { label: 'Owner of a new shop', note: 'Runs the shop, no order yet', signedIn: true },
};

const EMAIL = 'amina.preview@example.test';

/** The returning shopper's past in this shop, from /__dev/persona.json. */
export interface ShopperPast {
  address: Address;
  cart: unknown[];
  orders: Order[];
  viewed: unknown[];
  /** Other people's orders, for the owner, by their email. */
  customers: Record<string, Order[]>;
}

/** Write a persona's state into this origin's localStorage (every page of the site reads it). */
export function applyPersona(id: string, past?: ShopperPast) {
  const persona = PERSONAS[id] ?? PERSONAS.guest!;
  const shopper = id === 'shopper' ? past : undefined;
  const staff = id === 'owner' || id === 'opening';
  const name = shopper ? 'Amina Ngo' : staff ? 'Sam Diallo' : 'Léa Martin';
  const email = shopper ? EMAIL : staff ? 'owner.preview@example.test' : 'lea.preview@example.test';
  localStorage.setItem(
    KEYS.backend,
    JSON.stringify({
      // No password hash: preview sign-ins happen by state, not by typing one.
      users: persona.signedIn ? { [email]: { hash: '', name, confirmed: true, country: shop.country, ...(staff ? { staff } : {}), ...(shopper ? { address: shopper.address } : {}) } } : {},
      orders: shopper ? { [email]: [...shopper.orders].reverse() } : id === 'owner' ? past?.customers : {},
      signedIn: persona.signedIn ? email : null,
    }),
  );
  localStorage.removeItem('shop:local-messages');
  localStorage.setItem(KEYS.session, JSON.stringify(persona.signedIn ? { name, email } : null));
  localStorage.setItem(KEYS.cart, JSON.stringify(shopper?.cart ?? []));
  if (!shopper) localStorage.setItem(KEYS.favorites, '[]');
  // History starts on; the returning shopper has looked at a few pieces lately.
  localStorage.setItem(KEYS.historyOn, '1');
  localStorage.setItem(KEYS.history, JSON.stringify(shopper?.viewed ?? []));
}
