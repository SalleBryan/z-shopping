// Invented shoppers for the dev preview. Each one is a ready-made state for
// the local stand-in backend, the cart and the header session, so any page can
// be opened signed in or out without anyone typing a password.
// Only src/dev/persona-switch.ts imports this, and that runs on the dev server only.
import type { Order } from '@/lib/account';

const KEYS = {
  backend: 'z-shopping:local-backend',
  session: 'z-shopping:session',
  cart: 'z-shopping:cart:v2',
  favorites: 'z-shopping:favorites:v2',
  history: 'z-shopping:history:v1',
  historyOn: 'z-shopping:history:on',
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
};

const EMAIL = 'amina.preview@example.test';
const ADDRESS = { name: 'Amina Ngo', line1: '12 rue de la Paix', city: 'Paris', postalCode: '75002', country: 'FR' };

function order(id: string, status: string, daysAgo: number, steps: string[], items: Order['items'], tracking?: Order['tracking']): Order {
  const at = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
  const itemsCents = items.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
  return {
    orderId: `${at(daysAgo).replace(/[-:]/g, '').slice(0, 15)}-${id}`,
    status,
    createdAt: at(daysAgo),
    items,
    itemsCents,
    shippingCents: itemsCents >= 15000 ? 0 : 600,
    totalCents: itemsCents + (itemsCents >= 15000 ? 0 : 600),
    currency: 'EUR',
    shipping: { method: 'standard', address: ADDRESS },
    history: steps.map((s, i) => ({ status: s, at: at(daysAgo - i * 0.6) })),
    ...(tracking ? { tracking } : {}),
  };
}

const ORDERS: Order[] = [
  order('a1b2c3d4e5f6', 'DELIVERED', 21, ['PENDING_PAYMENT', 'PAID', 'PACKED', 'SHIPPED', 'DELIVERED'], [
    { productId: 'amiri-ma-1-low', name: 'MA-1 Low Top', size: '42', color: 'white-black', quantity: 1, unitPriceCents: 69000 },
  ]),
  order('b2c3d4e5f6a1', 'SHIPPED', 4, ['PENDING_PAYMENT', 'PAID', 'PACKED', 'SHIPPED'], [
    { productId: 'tipped-johnny-collar-polo', name: { en: 'Tipped Johnny Collar Polo', fr: 'Polo col Johnny à liserés' }, size: 'M', color: 'black', quantity: 2, unitPriceCents: 5500 },
    { productId: 'woven-rope-tote', name: { en: 'Woven Rope Tote', fr: 'Cabas tressé à anses en corde' }, size: 'one-size', color: 'cream', quantity: 1, unitPriceCents: 6500 },
  ], { carrier: 'Colissimo', number: '6A12345678901', url: 'https://www.laposte.fr/outils/suivre-vos-envois' }),
  order('c3d4e5f6a1b2', 'PENDING_PAYMENT', 0, ['PENDING_PAYMENT'], [
    { productId: 'jordan-11-cool-grey', name: 'Air Jordan 11 Cool Grey', size: '44', color: 'cool-grey', quantity: 1, unitPriceCents: 23000 },
  ]),
  order('d4e5f6a1b2c3', 'CANCELLED', 30, ['PENDING_PAYMENT', 'CANCELLED'], [
    { productId: 'gucci-tassel-loafer', name: { en: 'Tassel Loafer', fr: 'Mocassin à pampille' }, size: '41', color: 'black', quantity: 1, unitPriceCents: 89000 },
  ]),
];

/** Write a persona's state into this origin's localStorage (every page of the site reads it). */
export function applyPersona(id: string, cart: unknown[]) {
  const persona = PERSONAS[id] ?? PERSONAS.guest!;
  const shopper = id === 'shopper';
  const name = shopper ? 'Amina Ngo' : 'Léa Martin';
  const email = shopper ? EMAIL : 'lea.preview@example.test';
  localStorage.setItem(
    KEYS.backend,
    JSON.stringify({
      // No password hash: preview sign-ins happen by state, not by typing one.
      users: persona.signedIn ? { [email]: { hash: '', name, confirmed: true, country: 'FR', ...(shopper ? { address: ADDRESS } : {}) } } : {},
      orders: shopper ? { [email]: [...ORDERS].reverse() } : {},
      signedIn: persona.signedIn ? email : null,
    }),
  );
  localStorage.setItem(KEYS.session, JSON.stringify(persona.signedIn ? { name, email } : null));
  localStorage.setItem(KEYS.cart, JSON.stringify(shopper ? cart : []));
  if (!shopper) localStorage.setItem(KEYS.favorites, '[]');
  // History starts on; the returning shopper has looked at a few pieces lately.
  localStorage.setItem(KEYS.historyOn, '1');
  const viewedAgo = (mins: number) => new Date(Date.now() - mins * 60_000).toISOString();
  localStorage.setItem(
    KEYS.history,
    JSON.stringify(
      shopper
        ? [
            { id: 'prada-lug-loafer', at: viewedAgo(25), first: viewedAgo(60 * 72), count: 4 },
            { id: 'amiri-ma-1-low', at: viewedAgo(95), first: viewedAgo(60 * 24 * 25), count: 6 },
            { id: 'givenchy-patent-derby', at: viewedAgo(190), first: viewedAgo(190), count: 1 },
            { id: 'plaid-overshirt', at: viewedAgo(60 * 26), first: viewedAgo(60 * 30), count: 2 },
            { id: 'woven-rope-tote', at: viewedAgo(60 * 50), first: viewedAgo(60 * 24 * 9), count: 3 },
          ]
        : [],
    ),
  );
}
