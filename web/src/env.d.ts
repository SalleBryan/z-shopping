interface ImportMetaEnv {
  readonly PUBLIC_API_URL?: string;
  readonly PUBLIC_AWS_REGION?: string;
  readonly PUBLIC_USER_POOL_ID?: string;
  readonly PUBLIC_USER_POOL_CLIENT_ID?: string;
  readonly PUBLIC_LIVE_STOCK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
