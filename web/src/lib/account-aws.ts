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
  signOut,
  signUp,
  updateUserAttributes,
} from 'aws-amplify/auth';
import { backend } from '@/lib/backend';
import { AccountError, isAddress, type Account, type AccountBackend, type Order, type SignInResult } from '@/lib/account';

Amplify.configure({
  Auth: { Cognito: { userPoolId: backend.userPoolId!, userPoolClientId: backend.userPoolClientId! } },
});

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
  try {
    await getCurrentUser();
  } catch {
    return null;
  }
  const attrs = await fetchUserAttributes();
  return { email: attrs.email ?? '', name: attrs.name ?? '', address: parseAddress(attrs.address) };
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = (await fetchAuthSession()).tokens?.accessToken?.toString();
  if (!token) throw new AccountError('auth.error.signed-out');
  const res = await fetch(`${backend.apiUrl}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers },
  });
  if (res.status === 404) throw new AccountError('order.error.not-found');
  if (res.status === 400) throw new AccountError('checkout.error.rejected');
  if (!res.ok) throw new AccountError('auth.error.generic');
  return (await res.json()) as T;
}

const impl: AccountBackend = {
  current,
  signIn: (email, password) => guard(async () => step(await signIn({ username: email, password }))),
  confirmTotp: (code) => guard(async () => step(await confirmSignIn({ challengeResponse: code }))),
  signUp: (email, password, name) =>
    guard(async () => {
      await signUp({ username: email, password, options: { userAttributes: { email, name } } });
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
};

export default impl;
