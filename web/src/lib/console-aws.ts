// The console on AWS: staff accounts in a Cognito user pool of their own, the
// team on the platform's API, and orders on the shop's (infra/).
import { Amplify } from 'aws-amplify';
import {
  confirmResetPassword,
  confirmSignIn,
  fetchAuthSession,
  getCurrentUser,
  resetPassword,
  setUpTOTP,
  signIn,
  signOut,
  updateMFAPreference,
  verifyTOTPSetup,
} from 'aws-amplify/auth';
import { AccountError, type SignInResult } from '@/lib/account';
import type { AdminBackend } from '@/lib/admin';
import { callApi } from '@/lib/api';
import { backend } from '@/lib/backend';
import type { ConsoleBackend, ShopFile } from '@/lib/console';
import { shop } from '@/lib/shop';
import type { Opened } from '@/lib/piece-draft';
import type { ShopProduct } from '@/lib/products';
import type { ShopPromos } from '@/lib/promos';
import type { Settings } from '@/lib/settings';
import { guard } from '@/lib/sign-in-errors';
import type { ShopFacts } from '@/lib/shops';
import type { Versions } from '@/lib/versions';
import type { Me, Team } from '@/lib/staff';
import type { Places } from '@/lib/places';
import type { ShopStock } from '@/lib/stockroom';

Amplify.configure({ Auth: { Cognito: { userPoolId: backend.staffPoolId!, userPoolClientId: backend.staffClientId! } } });

function step(result: { isSignedIn: boolean; nextStep: { signInStep: string } }): SignInResult {
  if (result.isSignedIn) return { done: true };
  switch (result.nextStep.signInStep) {
    case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED':
      return { done: false, next: 'new-password' };
    case 'CONFIRM_SIGN_IN_WITH_TOTP_CODE':
      return { done: false, next: 'totp' };
    default:
      throw new AccountError('auth.error.reset-required');
  }
}

const token = async () => (await fetchAuthSession()).tokens?.accessToken?.toString();
const platform = async <T>(path: string, body?: object) =>
  callApi<T>(`${backend.staffApiUrl}${path}`, await token(), body && { method: 'POST', body: JSON.stringify(body) });
const ofShop = async <T>(path: string, body?: object) => callApi<T>(`${backend.apiUrl}${path}`, await token(), body && { method: 'POST', body: JSON.stringify(body) });
/** The same refusal, in the words of the page it happens on. */
const inWords = (words: Record<string, string>) => (e: unknown) => {
  throw e instanceof AccountError && words[e.key] ? new AccountError(words[e.key]!) : e;
};

const orders: AdminBackend = {
  list: (view, after) => ofShop(`/admin/orders?${new URLSearchParams({ view, ...(after ? { after } : {}) })}`),
  search: (asked) => ofShop(`/admin/orders?${new URLSearchParams({ q: asked })}`),
  done: (id) => ofShop<{ done: Awaited<ReturnType<AdminBackend['done']>> }>(`/admin/orders/${encodeURIComponent(id)}`).then((r) => r.done),
  act: ({ orderId, userId }, action) =>
    ofShop<Awaited<ReturnType<AdminBackend['act']>>>(`/admin/orders/${encodeURIComponent(orderId)}`, { customer: userId, ...action }).catch(
      inWords({ 'checkout.error.rejected': 'admin.error.rejected', 'order.error.not-found': 'admin.error.changed' }),
    ),
};
const ofProducts = inWords({ 'checkout.error.rejected': 'products.error.rejected', 'admin.error.changed': 'products.error.changed', 'order.error.not-found': 'products.error.gone' });
const ofStock = inWords({ 'checkout.error.rejected': 'stock.error.rejected', 'admin.error.changed': 'stock.error.changed' });
const teamPath = (shopId: string) => `/shops/${encodeURIComponent(shopId)}/team`;

const impl: ConsoleBackend = {
  accounts: {
    signIn: (email, password) => guard(async () => step(await signIn({ username: email, password }))),
    confirmTotp: (code) => guard(async () => step(await confirmSignIn({ challengeResponse: code }))),
    newPassword: (password) => guard(async () => step(await confirmSignIn({ challengeResponse: password }))),
    requestReset: (email) => guard(async () => void (await resetPassword({ username: email }))),
    confirmReset: (email, code, password) => guard(() => confirmResetPassword({ username: email, confirmationCode: code, newPassword: password })),
    signOut: () => guard(() => signOut()),
    async me() {
      try {
        await getCurrentUser();
      } catch {
        return null;
      }
      return platform<Me>('/me').catch((e) => {
        // Signed out elsewhere, or the account was closed.
        if (e instanceof AccountError && e.key === 'auth.error.signed-out') return null;
        throw e;
      });
    },
    startTwoStep: () =>
      guard(async () => {
        const [setup, session] = await Promise.all([setUpTOTP(), fetchAuthSession()]);
        return { secret: setup.sharedSecret, uri: setup.getSetupUri(shop.name, String(session.tokens?.idToken?.payload.email ?? '')).toString() };
      }),
    finishTwoStep: (code) =>
      guard(async () => {
        await verifyTOTPSetup({ code });
        await updateMFAPreference({ totp: 'PREFERRED' });
      }),
  },
  orders,
  shops: () => platform<{ shops: ShopFacts[] }>('/shops').then((r) => r.shops),
  shop: (shopId) => platform<ShopFile>(`/shops/${encodeURIComponent(shopId)}`),
  create: (answers) => platform<ShopFile>('/shops', answers).catch(inWords({ 'checkout.error.rejected': 'newShop.error.rejected' })),
  versions: () => platform<Versions>('/updates'),
  setVersions: (action) => platform<Versions>('/updates', action).catch(inWords({ 'checkout.error.rejected': 'updates.error.changed', 'admin.error.changed': 'updates.error.changed' })),
  settle: (shopId, action) => platform<ShopFile>(`/shops/${encodeURIComponent(shopId)}`, action).catch(inWords({ 'checkout.error.rejected': 'shops.error.changed', 'admin.error.changed': 'shops.error.changed' })),
  team: (shopId) => platform<Team>(teamPath(shopId)),
  change: (shopId, action) => platform<Team>(teamPath(shopId), action).catch(inWords({ 'checkout.error.rejected': 'team.error.rejected', 'admin.error.changed': 'team.error.changed' })),
  settings: () => ofShop<Settings>('/admin/settings'),
  set: (action) => ofShop<Settings>('/admin/settings', action).catch(inWords({ 'checkout.error.rejected': 'settings.error.rejected', 'admin.error.changed': 'settings.error.changed' })),
  products: () => ofShop<{ products: ShopProduct[]; photos: Record<string, string> }>('/admin/products'),
  setProduct: (action) =>
    ofShop<{ product: ShopProduct }>('/admin/products', action)
      .then((r) => r.product)
      .catch(ofProducts),
  piece: (id) => ofShop<Opened>(`/admin/products/${encodeURIComponent(id)}`).catch(ofProducts),
  setPiece: (action) => ofShop<Partial<Opened>>('/admin/products', action).catch(ofProducts),
  promos: () => ofShop('/admin/promos'),
  setPromo: (action) => ofShop<ShopPromos>('/admin/promos', action).catch(inWords({ 'checkout.error.rejected': 'promos.error.rejected', 'admin.error.changed': 'promos.error.changed' })),
  stock: () => ofShop('/admin/stock'),
  places: () => ofShop<{ places: Places }>('/admin/stock?places').then((r) => r.places),
  setPlaces: (list, rev) =>
    ofShop<{ places: Places }>('/admin/stock', { do: 'places', places: list, rev })
      .then((r) => r.places)
      .catch(inWords({ 'checkout.error.rejected': 'places.error.rejected', 'admin.error.changed': 'places.error.changed' })),
  setStock: (action) =>
    ofShop<{ item: ShopStock }>('/admin/stock', action)
      .then((r) => r.item)
      .catch(ofStock),
  async photo(file, of = 'products') {
    const { photo, url, upload } = await ofShop<{ photo: string; url: string; upload: { url: string; fields: Record<string, string> } }>(`/admin/${of}`, { do: 'photo', type: file.type }).catch(ofProducts);
    // Straight to where photos are kept, which takes this one file and nothing else.
    const form = new FormData();
    for (const [name, value] of Object.entries(upload.fields)) form.append(name, value);
    form.append('file', file);
    const sent = await fetch(upload.url, { method: 'POST', body: form }).catch(() => undefined);
    if (!sent?.ok) throw new AccountError('products.error.photo');
    return { photo, url };
  },
};

export default impl;
