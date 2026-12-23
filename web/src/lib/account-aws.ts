// Accounts on Amazon Cognito (through Amplify Auth) and orders on the HTTP API.
// Passwords go straight to Cognito over SRP; this code never stores them.
import { Amplify } from 'aws-amplify';
import {
  confirmResetPassword,
  confirmSignIn,
  confirmSignUp,
  fetchAuthSession,
  fetchUserAttributes,
  getCurrentUser,
  resendSignUpCode,
  resetPassword,
  signIn,
  signInWithRedirect,
  signOut,
  signUp,
  updateUserAttributes,
} from 'aws-amplify/auth';
import 'aws-amplify/auth/enable-oauth-listener';
import { Hub } from 'aws-amplify/utils';
import type { Availability } from '@/lib/inventory';
import { backend } from '@/lib/backend';
import { LOCALES } from '@/lib/i18n';
import { STAFF, type AdminBackend } from '@/lib/admin';
import { AccountError, type Account, type AccountBackend, type Order, type SignInResult } from '@/lib/account';
import { isAddress } from '@/lib/address';

// Social sign-in returns to the sign-in page of the language it started in;
// the stack registers every language's page as a callback URL.
const here = location.pathname.split('/')[1];
const ordered = [...LOCALES].sort((a, b) => Number(b.id === here) - Number(a.id === here));
Amplify.configure({
  Auth: {
    Cognito: {
      userPoolId: backend.userPoolId!,
      userPoolClientId: backend.userPoolClientId!,
      ...(backend.authDomain
        ? {
            loginWith: {
              oauth: {
                domain: backend.authDomain,
                scopes: ['openid', 'email', 'profile'],
                redirectSignIn: ordered.map((l) => `${location.origin}/${l.id}/account/sign-in/`),
                redirectSignOut: ordered.map((l) => `${location.origin}/${l.id}/`),
                responseType: 'code' as const,
              },
            },
          }
        : {}),
    },
  },
});

// Back from a provider with ?code=: wait for Amplify to swap it for tokens
// before anyone asks who is signed in.
const params = new URLSearchParams(location.search);
const returning =
  params.has('code') && params.has('state')
    ? new Promise<void>((resolve) => {
        const stop = Hub.listen('auth', ({ payload }) => {
          if (payload.event === 'signInWithRedirect' || payload.event === 'signInWithRedirect_failure') {
            stop();
            resolve();
          }
        });
      })
    : undefined;

const ERRORS: Record<string, string> = {
  NotAuthorizedException: 'auth.error.credentials',
  UserNotFoundException: 'auth.error.credentials',
  UsernameExistsException: 'auth.error.exists',
  CodeMismatchException: 'auth.error.code',
  ExpiredCodeException: 'auth.error.expired',
  InvalidPasswordException: 'auth.error.password',
  InvalidParameterException: 'auth.error.invalid',
  LimitExceededException: 'auth.error.limit',
  TooManyRequestsException: 'auth.error.limit',
  TooManyFailedAttemptsException: 'auth.error.limit',
  UserAlreadyAuthenticatedException: 'auth.error.signed-in',
};

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof AccountError) throw e;
    const name = (e as { name?: string }).name ?? '';
    throw new AccountError(ERRORS[name] ?? 'auth.error.generic');
  }
}

function step(result: { isSignedIn: boolean; nextStep: { signInStep: string } }): SignInResult {
  if (result.isSignedIn) return { done: true };
  switch (result.nextStep.signInStep) {
    case 'CONFIRM_SIGN_UP':
      return { done: false, next: 'confirm-sign-up' };
    case 'CONFIRM_SIGN_IN_WITH_TOTP_CODE':
      return { done: false, next: 'totp' };
    default:
      // Any other challenge (for example a forced reset) is finished on the reset page.
      throw new AccountError('auth.error.reset-required');
  }
}

function parseAddress(raw: string | undefined) {
  if (!raw) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return isAddress(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

async function current(): Promise<Account | null> {
  await returning;
  try {
    await getCurrentUser();
  } catch {
    return null;
  }
  const [attrs, session] = await Promise.all([fetchUserAttributes(), fetchAuthSession()]);
  const groups = session.tokens?.accessToken?.payload['cognito:groups'];
  // Instagram shares no email, so its accounts carry a placeholder on the
  // reserved .invalid domain (see infra/functions/instagram_oidc.py): never show it.
  const email = attrs.email && !attrs.email.endsWith('.invalid') ? attrs.email : '';
  const country = attrs['custom:country'];
  return { email, name: attrs.name ?? '', address: parseAddress(attrs.address), ...(country ? { country } : {}), ...(Array.isArray(groups) && groups.includes(STAFF) ? { staff: true } : {}) };
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = (await fetchAuthSession()).tokens?.accessToken?.toString();
  if (!token) throw new AccountError('auth.error.signed-out');
  const res = await fetch(`${backend.apiUrl}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers },
  });
  if (res.status === 403) throw new AccountError('admin.error.staff');
  if (res.status === 404) throw new AccountError('order.error.not-found');
  if (res.status === 400) throw new AccountError('checkout.error.rejected');
  if (res.status === 409) {
    const { code, availability } = (await res.json()) as { code?: string; availability?: Record<string, Availability> };
    const why: Record<string, string> = { unpaid: 'checkout.error.unpaid', return: 'return.error.changed', changed: 'admin.error.changed' };
    throw new AccountError(why[code ?? ''] ?? 'checkout.error.stock', availability);
  }
  if (res.status === 502) throw new AccountError('payment.error.provider');
  if (!res.ok) throw new AccountError('auth.error.generic');
  return (await res.json()) as T;
}

/** The order after a change to its returns; what the API refuses has its own words here. */
const aboutReturn = (id: string, body: object) =>
  api<{ order: Order }>(`/orders/${encodeURIComponent(id)}/returns`, { method: 'POST', body: JSON.stringify(body) }).then(
    (r) => r.order,
    (e) => {
      const words: Record<string, string> = { 'checkout.error.rejected': 'return.error.rejected', 'checkout.error.stock': 'return.error.stock' };
      throw e instanceof AccountError && words[e.key] ? new AccountError(words[e.key]!, e.stock) : e;
    },
  );

const impl: AccountBackend = {
  current,
  signIn: (email, password) => guard(async () => step(await signIn({ username: email, password }))),
  signInWith: (provider) =>
    guard(async () => {
      if (!backend.authDomain) throw new AccountError('auth.error.social');
      const known = provider.cognito === 'Google' || provider.cognito === 'Facebook' || provider.cognito === 'Amazon' || provider.cognito === 'Apple';
      await signInWithRedirect({ provider: known ? (provider.cognito as 'Google' | 'Facebook') : { custom: provider.cognito } });
      // The page is leaving for the provider.
      return new Promise<SignInResult>(() => {});
    }),
  confirmTotp: (code) => guard(async () => step(await confirmSignIn({ challengeResponse: code }))),
  signUp: (email, password, name, country) =>
    guard(async () => {
      await signUp({ username: email, password, options: { userAttributes: { email, name, ...(country ? { 'custom:country': country } : {}) } } });
    }),
  confirmSignUp: (email, code) => guard(async () => void (await confirmSignUp({ username: email, confirmationCode: code }))),
  resendCode: (email) => guard(async () => void (await resendSignUpCode({ username: email }))),
  requestReset: (email) => guard(async () => void (await resetPassword({ username: email }))),
  confirmReset: (email, code, password) =>
    guard(async () => confirmResetPassword({ username: email, confirmationCode: code, newPassword: password })),
  updateAccount: (patch) =>
    guard(async () => {
      await updateUserAttributes({
        userAttributes: {
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.address !== undefined ? { address: JSON.stringify(patch.address) } : {}),
          ...(patch.country !== undefined ? { 'custom:country': patch.country } : {}),
        },
      });
      return (await current())!;
    }),
  signOut: () => guard(() => signOut()),
  listOrders: () => api<{ orders: Order[] }>('/orders').then((r) => r.orders),
  getOrder: (id) => api<Order>(`/orders/${encodeURIComponent(id)}`).catch((e) => {
    if (e instanceof AccountError && e.key === 'order.error.not-found') return null;
    throw e;
  }),
  placeOrder: (order) => api<Order>('/orders', { method: 'POST', body: JSON.stringify(order) }),
  startPayment: (id, payment) => api<{ order: Order; url?: string }>(`/orders/${encodeURIComponent(id)}/payment`, { method: 'POST', body: JSON.stringify(payment ? { payment } : {}) }),
  checkPayment: (id) => api<{ order: Order }>(`/orders/${encodeURIComponent(id)}/payment`).then((r) => r.order),
  setUpdates: (id, updates) => api<{ order: Order }>(`/orders/${encodeURIComponent(id)}/updates`, { method: 'POST', body: JSON.stringify({ updates }) }).then((r) => r.order),
  askReturn: (id, wanted) => aboutReturn(id, wanted),
  cancelReturn: (id, returnId) => aboutReturn(id, { cancel: returnId }),
};

export const admin: AdminBackend = {
  list: (view, after) => api(`/admin/orders?${new URLSearchParams({ view, ...(after ? { after } : {}) })}`),
  search: (asked) => api(`/admin/orders?${new URLSearchParams({ q: asked })}`),
  act: ({ orderId, userId }, action) =>
    api<Awaited<ReturnType<AdminBackend['act']>>>(`/admin/orders/${encodeURIComponent(orderId)}`, { method: 'POST', body: JSON.stringify({ customer: userId, ...action }) }).catch((e) => {
      const words: Record<string, string> = { 'checkout.error.rejected': 'admin.error.rejected', 'order.error.not-found': 'admin.error.changed' };
      throw e instanceof AccountError && words[e.key] ? new AccountError(words[e.key]!) : e;
    }),
};

export default impl;
