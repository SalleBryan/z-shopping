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
};

export type BackendMode = 'aws' | 'local' | 'off';
export const backendMode: BackendMode =
  backend.apiUrl && backend.userPoolId && backend.userPoolClientId ? 'aws' : env.DEV ? 'local' : 'off';
