/** The number of the published settings this build has (published.mjs); 0 when the shop changed none. */
declare module 'virtual:settings-version' {
  const version: number;
  export default version;
}

/** A file of the shop's look as it was set up, whatever was published since (published.mjs). */
declare module '*?drawn&raw' {
  const text: string;
  export default text;
}

interface ImportMetaEnv {
  readonly PUBLIC_API_URL?: string;
  readonly PUBLIC_PHOTOS_URL?: string;
  readonly PUBLIC_AWS_REGION?: string;
  readonly PUBLIC_USER_POOL_ID?: string;
  readonly PUBLIC_USER_POOL_CLIENT_ID?: string;
  readonly PUBLIC_STAFF_API_URL?: string;
  readonly PUBLIC_STAFF_POOL_ID?: string;
  readonly PUBLIC_STAFF_CLIENT_ID?: string;
  readonly PUBLIC_AUTH_DOMAIN?: string;
  readonly PUBLIC_AUTH_PROVIDERS?: string;
  readonly PUBLIC_PAYMENT_PROVIDERS?: string;
  readonly PUBLIC_MESSAGE_CHANNELS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
