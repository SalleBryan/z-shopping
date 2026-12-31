// The console's contract: the accounts of the people who run shops, their
// team, and the shop's orders. Staff accounts have nothing to do with the
// customers' (src/lib/account.ts): another user pool on AWS, another record in
// the local stand-in. Loaded only on the console's pages.
import type { Answers } from '../../new-shop.mjs';
import type { AccountBackend, SignInResult } from '@/lib/account';
import type { AdminBackend } from '@/lib/admin';
import { backend, backendMode } from '@/lib/backend';
import { keepFresh } from '@/lib/fresh-page';
import { shop } from '@/lib/shop';
import type { Opened, PieceAction } from '@/lib/piece-draft';
import type { ProductAction, ShopProduct } from '@/lib/products';
import type { PromoAction, ShopPromos } from '@/lib/promos';
import type { Settings, SettingsAction } from '@/lib/settings';
import type { ShopFacts } from '@/lib/shops';
import type { ShopSummary } from '@/lib/summary';
import type { Versions, VersionsAction } from '@/lib/versions';
import type { Me, Person, Team, TeamChange, WorkPlace } from '@/lib/staff';
import type { PlaceDraft, Places } from '@/lib/places';
import type { ShopStock, StockAction } from '@/lib/stockroom';

export type TeamAction =
  | { do: 'invite'; name: string; email: string; role: string; extra: string[]; place?: string; locale: string }
  | { do: 'resend'; person: string; locale: string }
  | { do: 'change'; person: string; role: string; extra: string[]; place?: string }
  | { do: 'remove'; person: string }
  /** For how many days the platform's support may see the orders; null stops it. */
  | { do: 'support'; days: number | null };

/** What the platform settles with a shop. `rev`: as whoever asks saw it last. */
export type TermsAction =
  | { do: 'plan'; plan: string; rev?: string }
  | { do: 'suspend'; why: string; rev?: string }
  | { do: 'reopen'; rev?: string }
  /** Has its site built again, when it did not follow a change. */
  | { do: 'tell' }
  /** Sets it up again, when that stopped. */
  | { do: 'setUp' };
/** A shop, what passed between it and the platform, and after a change whether it could be told. */
export interface ShopFile {
  shop: ShopFacts;
  log: TeamChange[];
  told?: boolean;
}

export interface StaffAccounts extends Pick<AccountBackend, 'signIn' | 'confirmTotp' | 'requestReset' | 'confirmReset' | 'signOut'> {
  /** Who is signed in and where they work; null when nobody is. */
  me(): Promise<Me | null>;
  /** The password someone chooses the first time, in place of the one they were sent. */
  newPassword(password: string): Promise<SignInResult>;
  /** What an authenticator app needs: the key, and the address that opens the app with it. */
  startTwoStep(): Promise<{ secret: string; uri: string }>;
  finishTwoStep(code: string): Promise<void>;
}
export interface ConsoleBackend {
  accounts: StaffAccounts;
  orders: AdminBackend;
  /** Every shop of the platform, for its own people only. */
  shops(): Promise<ShopFacts[]>;
  shop(shopId: string): Promise<ShopFile>;
  /** A new shop, which is then set up. */
  create(answers: Answers): Promise<ShopFile>;
  settle(shopId: string, action: TermsAction): Promise<ShopFile>;
  /** Which shop runs on which version of the platform, and changing that. */
  versions(): Promise<Versions>;
  setVersions(action: VersionsAction): Promise<Versions>;
  team(shopId: string): Promise<Team>;
  change(shopId: string, action: TeamAction): Promise<Team>;
  settings(): Promise<Settings>;
  set(action: SettingsAction): Promise<Settings>;
  /** With where to see the photos of those someone added or edited. */
  products(): Promise<{ products: ShopProduct[]; photos: Record<string, string> }>;
  /** The product after the change. */
  setProduct(action: ProductAction): Promise<ShopProduct>;
  piece(id: string): Promise<Opened>;
  /** The product after it; nothing once a new one was discarded. */
  setPiece(action: PieceAction): Promise<Partial<Opened>>;
  /** Sends a photo, to be used in the draft of a product or of the settings. */
  photo(file: Blob, of?: 'products' | 'settings'): Promise<{ photo: string; url: string }>;
  /** With where to see the photos of the products someone added or edited. */
  stock(): Promise<{ stock: ShopStock[]; places: Places; photos: Record<string, string> }>;
  /** Where the shop keeps its stock, and changing that. */
  places(): Promise<Places>;
  setPlaces(list: PlaceDraft[], rev?: string): Promise<Places>;
  /** The shop's promo codes, newest first, and the same after a change. */
  promos(): Promise<ShopPromos>;
  setPromo(action: PromoAction): Promise<ShopPromos>;
  /** What the shop sold and earned on the last days, and the cash it is owed. */
  summary(): Promise<ShopSummary>;
  /** The stock of the product after the change. */
  setStock(action: StockAction): Promise<ShopStock>;
}

export async function consoleBackend(): Promise<ConsoleBackend | null> {
  if (backendMode === 'local') return (await import('@/lib/local-console')).default;
  return backendMode === 'aws' && backend.staffApiUrl && backend.staffPoolId && backend.staffClientId ? (await import('@/lib/console-aws')).default : null;
}

export interface Visit {
  api: ConsoleBackend;
  me: Me;
  /** This shop, when they work in it. */
  here?: WorkPlace;
}
let visit: Promise<Visit | null | 'off'> | undefined;
/** Who is here, asked once for the whole page; null when nobody is signed in. */
export function currentVisit(again = false) {
  keepFresh();
  if (again) visit = undefined;
  visit ??= consoleBackend().then(async (api) => {
    if (!api) return 'off';
    const me = await api.accounts.me();
    return me && { api, me, here: me.shops.find((s) => s.id === shop.id) };
  });
  // A failed one can be tried again.
  visit.catch(() => (visit = undefined));
  return visit;
}

export type { Me, Person, Team };
