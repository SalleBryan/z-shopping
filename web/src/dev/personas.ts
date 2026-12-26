// Invented shoppers for the dev preview. Each one is a ready-made state for
// the local stand-in backend, the cart and the header session, so any page can
// be opened signed in or out without anyone typing a password.
// Only src/dev/persona-switch.ts imports this, and that runs on the dev server only.
import type { Order } from '@/lib/account';
import type { Address } from '@/lib/address';
import { ALERTS_KEY, type AlertStore } from '@/lib/local-alerts';
import { PROMOS_KEY, type PromoStore } from '@/lib/local-promos';
import { COUNTS_KEY, guestId, type Counts } from '@/lib/local-backend';
import { PLACES_KEY } from '@/lib/local-places';
import type { Place } from '@/lib/places';
import { CATALOGUE_KEY, PIECES_KEY, showEdited, type PieceStore } from '@/lib/local-catalogue';
import type { ShopProduct } from '@/lib/products';
import { SETTINGS_KEY, showPublished, type SettingsStore } from '@/lib/local-settings';
import { STAFF_KEY, type LocalPerson, type LocalRun, type StaffStore } from '@/lib/local-staff';
import { shop } from '@/lib/shop';
import type { ShopFacts } from '@/lib/shops';
import type { CashDue } from '@/lib/summary';
import type { Release } from '@/lib/versions';
import type { TeamChange } from '@/lib/staff';
import { $alerts, type KeptAlert } from '@/stores/alerts';
import { $guestOrders } from '@/stores/guest-orders';
import { $promo } from '@/stores/promo';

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
  visitor: { label: 'Customer without an account', note: 'Signed out, with a full bag and orders placed on this device', signedIn: false },
  owner: { label: 'Shop owner', note: 'Runs the shop and its team, with orders at every stage from several customers', signedIn: false },
  opening: { label: 'Owner of a new shop', note: 'Runs the shop alone, no order yet', signedIn: false },
  manager: { label: 'Manager', note: 'Runs the orders, not the team; packs in another shop too', signedIn: false },
  packer: { label: 'Orders', note: 'Packs, sends and counts the stock, cannot confirm refunds', signedIn: false },
  warehouse: { label: 'Warehouse', note: 'Packs and counts in one warehouse only', signedIn: false },
  catalogue: { label: 'Catalogue', note: 'Sets prices, edits products and counts the stock, sees no order', signedIn: false },
  accounts: { label: 'Accounts', note: 'Only looks', signedIn: false },
  support: { label: 'Platform support', note: 'Works for the platform, with shops at every stage; sees orders only when let in', signedIn: false },
  unstaffed: { label: 'Platform support, new shop', note: 'The platform has this shop only, and has to name its first owner', signedIn: false },
  passerby: { label: 'Someone from another shop', note: 'Has a staff account, but not here', signedIn: false },
};

const EMAIL = 'amina.preview@example.test';

/** The returning shopper's past in this shop, from /__dev/persona.json. */
export interface ShopperPast {
  address: Address;
  cart: unknown[];
  orders: Order[];
  viewed: unknown[];
  /** Other people's orders, for the shop's own pages, by their email. */
  customers: Record<string, Order[]>;
  /** Who works in the shop, its owner first. */
  team: LocalPerson[];
  /** What the shop published by itself, newest first. */
  versions: SettingsStore['versions'];
  /** What was changed about its products. */
  products: Record<string, ShopProduct>;
  /** What arrived and was counted, on top of the opening stock. */
  stock: Counts;
  /** The products that have an opening stock. */
  counted: string[];
  /** Who waits for a product to be back or cheaper, and what of it is the returning shopper's. */
  alerts: AlertStore;
  kept: KeptAlert[];
  promos: PromoStore;
  /** What couriers still have of what they collected. */
  cash: Record<string, CashDue>;
  /** Its products that wait to be published. */
  drafts: PieceStore['drafts'];
  /** Where it keeps its stock, when that is more than one place. */
  places: Place[];
  /** The other shops of the platform. */
  shops: ShopFacts[];
  logs: Record<string, TeamChange[]>;
  /** Invented versions of the platform, and which shop runs on which. */
  releases: Release[];
  runs: Record<string, LocalRun>;
}

/** The people who open the shop's own pages, and which of the team each one is. */
const STAFF: Record<string, string> = { owner: 'owner', opening: 'owner', manager: 'manager', packer: 'orders', warehouse: 'orders', catalogue: 'catalogue', accounts: 'accounts', support: '', unstaffed: '', passerby: '' };
export const hasPast = (id: string) => id === 'shopper' || id === 'visitor' || id in STAFF;

function staffOf(id: string, past: ShopperPast): StaffStore {
  const people = id === 'opening' ? past.team.slice(0, 1) : id === 'unstaffed' ? [] : past.team;
  const platform = { person: 'support.preview@example.test', name: 'Bryan', email: 'support.preview@example.test' };
  const log = people.map((p) => ({ id: p.person, at: p.since, what: p.status === 'active' ? ('join' as const) : ('invite' as const), about: p.name, role: p.role, ...(p.status === 'active' ? {} : { by: people[0]!.name }) }));
  return {
    people,
    log: log.sort((a, b) => b.at.localeCompare(a.at)),
    ...(id === 'manager' ? { elsewhere: [{ id: 'another', name: 'Another shop', url: 'https://another.example.test', role: 'orders', can: [] }] } : {}),
    ...(id === 'support' || id === 'unstaffed' ? { platform } : {}),
    ...(id === 'support' ? { shops: past.shops.filter((s) => s.id !== shop.id), logs: past.logs, releases: past.releases, runs: past.runs } : {}),
    signedIn: STAFF[id] ? people.find((p) => p.role === STAFF[id] && !!p.place === (id === 'warehouse'))!.person : id === 'passerby' ? 'aicha.preview@example.test' : platform.person,
  };
}

/** Write a persona's state into this origin's localStorage (every page of the site reads it). */
export async function applyPersona(id: string, past?: ShopperPast) {
  const persona = PERSONAS[id] ?? PERSONAS.guest!;
  const shopper = id === 'shopper' ? past : undefined;
  const visitor = id === 'visitor';
  const staff = id in STAFF;
  const name = shopper ? 'Amina Ngo' : 'Léa Martin';
  const email = shopper ? EMAIL : 'lea.preview@example.test';
  if (staff) localStorage.setItem(STAFF_KEY, JSON.stringify(staffOf(id, past!)));
  else localStorage.removeItem(STAFF_KEY);
  // Only a shop that has been open for a while has changed its settings. The
  // manager finds a change the owner has not published.
  const old = staff && id !== 'opening' && id !== 'unstaffed';
  const versions = old ? past!.versions : [];
  const draft = id === 'manager' ? { values: { 'returns.days': 30 }, rev: 'preview', at: new Date(Date.now() - 25 * 60_000).toISOString(), by: past!.team[0]!.name } : undefined;
  if (staff) localStorage.setItem(SETTINGS_KEY, JSON.stringify({ versions, draft }));
  else localStorage.removeItem(SETTINGS_KEY);
  if (old) localStorage.setItem(CATALOGUE_KEY, JSON.stringify(past!.products));
  else localStorage.removeItem(CATALOGUE_KEY);
  if (old) localStorage.setItem(PIECES_KEY, JSON.stringify({ drafts: past!.drafts }));
  else localStorage.removeItem(PIECES_KEY);
  // A new shop has counted nothing yet.
  if (old) localStorage.setItem(COUNTS_KEY, JSON.stringify(past!.stock));
  else if (id === 'opening') localStorage.setItem(COUNTS_KEY, JSON.stringify(Object.fromEntries(past!.counted.map((product) => [product, { base: {}, changes: [] }]))));
  else localStorage.removeItem(COUNTS_KEY);
  if (old && past!.places.length) localStorage.setItem(PLACES_KEY, JSON.stringify({ list: past!.places, rev: 'preview' }));
  else localStorage.removeItem(PLACES_KEY);
  await showEdited();
  await showPublished(versions[0]?.version, versions[0]?.values);
  localStorage.setItem(
    KEYS.backend,
    JSON.stringify({
      // No password hash: preview sign-ins happen by state, not by typing one.
      users: persona.signedIn ? { [email]: { hash: '', name, confirmed: true, country: shop.country, ...(shopper ? { address: shopper.address } : {}) } } : {},
      orders: visitor ? Object.fromEntries(Object.entries(past!.customers).filter(([who]) => who.startsWith(guestId('')))) : shopper ? { [email]: [...shopper.orders].reverse() } : staff && id !== 'opening' && id !== 'unstaffed' ? past?.customers : {},
      signedIn: persona.signedIn ? email : null,
      ...(old ? { cash: past!.cash } : {}),
    }),
  );
  localStorage.removeItem('shop:local-messages');
  // A new shop has nobody waiting yet.
  if (old || shopper) localStorage.setItem(ALERTS_KEY, JSON.stringify(past!.alerts));
  else localStorage.removeItem(ALERTS_KEY);
  $alerts.set(shopper?.kept ?? []);
  if (old || shopper || visitor) localStorage.setItem(PROMOS_KEY, JSON.stringify(past!.promos));
  else localStorage.removeItem(PROMOS_KEY);
  $promo.set(undefined);
  localStorage.setItem(KEYS.session, JSON.stringify(persona.signedIn ? { name, email } : null));
  localStorage.setItem(KEYS.cart, JSON.stringify(shopper?.cart ?? (visitor ? past!.cart : [])));
  // All but the newest, which can be found again by its number and phone.
  const placed = visitor ? Object.entries(past!.customers).flatMap(([who, all]) => (who.startsWith(guestId('')) ? all : [])) : [];
  $guestOrders.set(placed.map((o) => ({ id: o.orderId, key: o.guest!.key! })).sort((a, b) => b.id.localeCompare(a.id)).slice(1));
  if (!shopper) localStorage.setItem(KEYS.favorites, '[]');
  // History starts on; the returning shopper has looked at a few pieces lately.
  localStorage.setItem(KEYS.historyOn, '1');
  localStorage.setItem(KEYS.history, JSON.stringify(shopper?.viewed ?? []));
}
