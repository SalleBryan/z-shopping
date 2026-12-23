// Where the backend lives. Every value comes from PUBLIC_* environment
// variables set in Amplify (or web/.env.local), filled from the CDK stack
// outputs. Without them, `astro dev` uses a local stand-in (src/lib/local-backend.ts)
// and a production build shows accounts and checkout as unavailable.
const env = import.meta.env;
const list = (value = ''): string[] => value.split(',').map((s) => s.trim()).filter(Boolean);

export const backend = {
  apiUrl: env.PUBLIC_API_URL?.replace(/\/$/, '') || undefined,
  region: env.PUBLIC_AWS_REGION || undefined,
  userPoolId: env.PUBLIC_USER_POOL_ID || undefined,
  userPoolClientId: env.PUBLIC_USER_POOL_CLIENT_ID || undefined,
  /** The people who run the shops: the platform stack's StaffApiUrl, StaffPoolId and StaffClientId, the same for every shop. */
  staffApiUrl: env.PUBLIC_STAFF_API_URL?.replace(/\/$/, '') || undefined,
  staffPoolId: env.PUBLIC_STAFF_POOL_ID || undefined,
  staffClientId: env.PUBLIC_STAFF_CLIENT_ID || undefined,
  /** Cognito domain for social sign-in (the stack's AuthDomain output), e.g. z-shop.auth.eu-west-3.amazoncognito.com. */
  authDomain: env.PUBLIC_AUTH_DOMAIN || undefined,
  /** Social providers the user pool offers (the stack's AuthProviders output), comma-separated ids such as google,facebook. */
  authProviders: list(env.PUBLIC_AUTH_PROVIDERS),
  /** Payment companies the order API can use (the stack's PaymentProviders output), such as pawapay,stripe. */
  paymentProviders: list(env.PUBLIC_PAYMENT_PROVIDERS),
  /** Where the order API can write to customers (the stack's MessageChannels output), such as whatsapp,sms. */
  messageChannels: list(env.PUBLIC_MESSAGE_CHANNELS),
};

export type BackendMode = 'aws' | 'local' | 'off';
export const backendMode: BackendMode =
  backend.apiUrl && backend.userPoolId && backend.userPoolClientId ? 'aws' : env.DEV ? 'local' : 'off';
