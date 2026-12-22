// Local stand-in for Cognito and the order API, used only by `astro dev` when
// no PUBLIC_* backend settings are present. Everything stays in this
// browser's localStorage; the page shows a banner saying so. It follows the
// real API's rules (prices from the catalogue, never from the cart) so the
// screens behave the same against AWS.
import { AccountError, type Account, type AccountBackend, type Order, type SignInResult } from '@/lib/account';
import { isComplete } from '@/lib/address';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { deliveryOptions } from '@/lib/delivery-areas';

/** Every confirmation code in local preview. Shown on screen by the auth forms. */
export const LOCAL_CODE = '123456';
const KEY = 'shop:local-backend';

interface Store {
  users: Record<string, { hash: string; name: string; confirmed: boolean; address?: Account['address']; picture?: string; country?: string }>;
  orders: Record<string, Order[]>;
  signedIn: string | null;
}

const load = (): Store => {
  try {
    return { users: {}, orders: {}, signedIn: null, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { users: {}, orders: {}, signedIn: null };
  }
};
const save = (s: Store) => localStorage.setItem(KEY, JSON.stringify(s));
const wait = () => new Promise((r) => setTimeout(r, 350));

async function hash(email: string, password: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${email}\n${password}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Same rule as the Cognito pool: 12+ characters with upper, lower and a digit.
const strong = (p: string) => p.length >= 12 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

function me(s: Store): string {
  if (!s.signedIn) throw new AccountError('auth.error.signed-out');
  return s.signedIn;
}

const impl: AccountBackend = {
  async current() {
    const s = load();
    const u = s.signedIn ? s.users[s.signedIn] : undefined;
    return u && s.signedIn ? { email: s.signedIn, name: u.name, address: u.address, picture: u.picture, country: u.country } : null;
  },
  async signIn(email, password): Promise<SignInResult> {
    await wait();
    const s = load();
    const u = s.users[email.toLowerCase()];
    if (!u || u.hash !== (await hash(email.toLowerCase(), password))) throw new AccountError('auth.error.credentials');
    if (!u.confirmed) return { done: false, next: 'confirm-sign-up' };
    s.signedIn = email.toLowerCase();
    save(s);
    return { done: true };
  },
  async signInWith(provider) {
    // Stands in for the round trip to the provider: one preview account each.
    await new Promise((r) => setTimeout(r, 700));
    const s = load();
    const id = `${provider.id}.preview@example.test`;
    s.users[id] ??= { hash: '', name: `${provider.label} Preview`, confirmed: true };
    s.signedIn = id;
    save(s);
    return { done: true };
  },
  async confirmTotp() {
    throw new AccountError('auth.error.generic');
  },
  async signUp(email, password, name, country) {
    await wait();
    const s = load();
    const id = email.toLowerCase();
    if (s.users[id]?.confirmed) throw new AccountError('auth.error.exists');
    if (!strong(password)) throw new AccountError('auth.error.password');
    s.users[id] = { hash: await hash(id, password), name, confirmed: false, ...(country ? { country } : {}) };
    save(s);
  },
  async confirmSignUp(email, code) {
    await wait();
    const s = load();
    const u = s.users[email.toLowerCase()];
    if (!u || code !== LOCAL_CODE) throw new AccountError('auth.error.code');
    u.confirmed = true;
    save(s);
  },
  async resendCode() {
    await wait();
  },
  async requestReset() {
    await wait();
  },
  async confirmReset(email, code, password) {
    await wait();
    const s = load();
    const u = s.users[email.toLowerCase()];
    if (!u || code !== LOCAL_CODE) throw new AccountError('auth.error.code');
    if (!strong(password)) throw new AccountError('auth.error.password');
    u.hash = await hash(email.toLowerCase(), password);
    save(s);
  },
  async updateAccount(patch) {
    await wait();
    const s = load();
    const u = s.users[me(s)]!;
    Object.assign(u, patch);
    save(s);
    return { email: me(s), name: u.name, address: u.address, picture: u.picture, country: u.country };
  },
  async setPicture(picture) {
    await wait();
    const s = load();
    const u = s.users[me(s)]!;
    if (picture === null) delete u.picture;
    else if (/^data:image\/(webp|png|jpeg);base64,/.test(picture) && picture.length < 200_000) u.picture = picture;
    else throw new AccountError('account.photo.unreadable');
    save(s);
    return { email: me(s), name: u.name, address: u.address, picture: u.picture, country: u.country };
  },
  async signOut() {
    const s = load();
    s.signedIn = null;
    save(s);
  },
  async listOrders() {
    await wait();
    const s = load();
    return [...(s.orders[me(s)] ?? [])].reverse();
  },
  async getOrder(orderId) {
    await wait();
    const s = load();
    return (s.orders[me(s)] ?? []).find((o) => o.orderId === orderId) ?? null;
  },
  async placeOrder(order) {
    await wait();
    const s = load();
    const user = me(s);
    // Price from the published catalogue, as the real API prices from its table.
    const res = await fetch(`/${DEFAULT_LOCALE}/search-index.json`);
    const catalogue = (await res.json()) as { id: string; name: string; price: number; sizes: string[]; colors: string[] }[];
    const items = order.items.map((line) => {
      const p = catalogue.find((c) => c.id === line.productId);
      if (!p || !p.sizes.includes(line.size) || !p.colors.includes(line.color)) throw new AccountError('checkout.error.rejected');
      if (line.quantity < 1 || line.quantity > shop.maxQuantityPerLine) throw new AccountError('checkout.error.rejected');
      return { ...line, name: p.name, unitPriceCents: p.price * 100 };
    });
    const itemsCents = items.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
    const delivery = deliveryOptions(order.shipping.address, itemsCents / 100).find((o) => o.method.id === order.shipping.method);
    if (!delivery || !isComplete(order.shipping.address)) throw new AccountError('checkout.error.rejected');
    const shippingCents = Math.round(delivery.cost * 100);
    const now = new Date().toISOString();
    const placed: Order = {
      orderId: `${now.replace(/[-:]/g, '').slice(0, 15)}-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      status: 'PENDING_PAYMENT',
      createdAt: now,
      items,
      itemsCents,
      shippingCents,
      totalCents: itemsCents + shippingCents,
      currency: shop.currency,
      shipping: { ...order.shipping, area: delivery.area, days: delivery.days },
      history: [{ status: 'PENDING_PAYMENT', at: now }],
    };
    (s.orders[user] ??= []).push(placed);
    save(s);
    return placed;
  },
};

export default impl;
