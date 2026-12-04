// Where the backend lives. Every value comes from PUBLIC_* environment
// variables set in Amplify (or web/.env.local), filled from the CDK stack
// outputs. Without them, `astro dev` uses a local stand-in (src/lib/local-backend.ts)
// and a production build shows accounts and checkout as unavailable.
const env = import.meta.env;

export const backend = {
  apiUrl: env.PUBLIC_API_URL?.replace(/\/$/, '') || undefined,
  region: env.PUBLIC_AWS_REGION || undefined,
  userPoolId: env.PUBLIC_USER_POOL_ID || undefined,
  userPoolClientId: env.PUBLIC_USER_POOL_CLIENT_ID || undefined,
  liveStock: env.PUBLIC_LIVE_STOCK === 'true',
  /** Cognito domain for social sign-in (the stack's AuthDomain output), e.g. z-shop.auth.eu-west-3.amazoncognito.com. */
  authDomain: env.PUBLIC_AUTH_DOMAIN || undefined,
  /** Social providers the user pool offers (the stack's AuthProviders output), comma-separated ids such as google,facebook. */
  authProviders: (env.PUBLIC_AUTH_PROVIDERS ?? '').split(',').map((s: string) => s.trim()).filter(Boolean) as string[],
};

export type BackendMode = 'aws' | 'local' | 'off';
export const backendMode: BackendMode =
  backend.apiUrl && backend.userPoolId && backend.userPoolClientId ? 'aws' : env.DEV ? 'local' : 'off';
