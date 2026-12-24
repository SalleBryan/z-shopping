// @ts-check
import { defineConfig } from 'astro/config';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import preact from '@astrojs/preact';
import icon from 'astro-icon';
import tailwindcss from '@tailwindcss/vite';
import { askEdited, editedInPreview, homeChanged } from './products.mjs';
import { askPublished, publishedSettings } from './published.mjs';
import { SHOP_DIR, SHOP_ID, shop } from './shop.mjs';
import { headInit } from './src/scripts/head-init.mjs';

// Backend origins come from the same PUBLIC_* variables the islands read
// (Amplify environment variables, or web/.env.local), so the CSP only
// allows the API and Cognito endpoints this build actually talks to.
const mode = process.argv.includes('dev') ? 'development' : 'production';
/** PUBLIC_* values from .env files (later files win), then the real environment. */
function publicEnv() {
  /** @type {Record<string, string>} */
  const out = {};
  for (const name of ['.env', `.env.${mode}`, '.env.local', `.env.${mode}.local`]) {
    if (!existsSync(name)) continue;
    for (const line of readFileSync(name, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*(PUBLIC_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  for (const [k, v] of Object.entries(process.env)) if (k.startsWith('PUBLIC_') && v) out[k] = v;
  return out;
}
const env = publicEnv();
const backendOrigins = [
  env.PUBLIC_API_URL && new URL(env.PUBLIC_API_URL).origin,
  env.PUBLIC_STAFF_API_URL && new URL(env.PUBLIC_STAFF_API_URL).origin,
  env.PUBLIC_AWS_REGION && `https://cognito-idp.${env.PUBLIC_AWS_REGION}.amazonaws.com`,
  // Social sign-in swaps its code for tokens at the Cognito domain.
  env.PUBLIC_AUTH_DOMAIN && `https://${env.PUBLIC_AUTH_DOMAIN.replace(/^https?:\/\//, '').replace(/\/$/, '')}`,
].filter(Boolean);
/** Where the staff's photos are kept until the site is built with them. */
const photosOrigin = env.PUBLIC_PHOTOS_URL ? [new URL(env.PUBLIC_PHOTOS_URL).origin] : [];

// What the shop published by itself. Only a build shows it; checking types does not need it.
const settings = process.argv.includes('build')
  ? { published: await askPublished(env.PUBLIC_API_URL) }
  : process.argv.includes('dev')
    ? { devFile: `.astro/published-${SHOP_ID}.json`, homeChanged }
    : {};
if (settings.published) await askEdited(env.PUBLIC_API_URL, SHOP_ID, settings.published);

/**
 * Dev server only: ?as=guest|shopper|new|owner on any page seeds an invented person
 * (src/dev/persona-switch.ts), so pages can be reviewed signed in or out
 * exactly as the platform looks. Nothing of this reaches a production build.
 */
const devPersonas = {
  name: 'dev-personas',
  hooks: {
    /** @param {{ command: string, injectRoute: (route: { pattern: string, entrypoint: string, prerender?: boolean }) => void, injectScript: (stage: 'page', content: string) => void }} options */
    'astro:config:setup': ({ command, injectRoute, injectScript }) => {
      if (command !== 'dev') return;
      injectRoute({ pattern: '/__dev/persona.json', entrypoint: './src/dev/persona.json.ts' });
      injectRoute({ pattern: '/__dev/stock.json', entrypoint: './src/dev/stock.json.ts' });
      injectRoute({ pattern: '/__dev/send', entrypoint: './src/dev/send.astro' });
      injectRoute({ pattern: '/__dev/returns', entrypoint: './src/dev/returns.astro' });
      injectRoute({ pattern: '/__dev/messages', entrypoint: './src/dev/messages.astro' });
      injectRoute({ pattern: '/__dev/pay', entrypoint: './src/dev/pay.astro' });
      injectScript('page', "import '/src/dev/persona-switch.ts';");
    },
  },
};

// The theme and market must apply before first paint, so BaseLayout inlines
// this small script instead of loading it; its hash lets the CSP allow exactly it.
/** @type {`sha256-${string}`} */
const headInitHash = `sha256-${createHash('sha256').update(headInit(shop)).digest('base64')}`;

// Static output: Amplify Hosting serves the built `dist/` folder.
export default defineConfig({
  // The preview looks exactly like the shop.
  devToolbar: { enabled: false },
  site: shop.url,
  // Each shop has its own logos and files, and its own build cache.
  publicDir: `./${SHOP_DIR}/public`,
  cacheDir: `./node_modules/.astro/${SHOP_ID}`,
  integrations: [preact(), icon(), devPersonas, editedInPreview(SHOP_ID, settings.devFile)],
  // No Markdown code blocks here, and Shiki's inline styles would break the CSP.
  markdown: { syntaxHighlight: false },
  vite: {
    plugins: [publishedSettings({ shopDir: SHOP_DIR, ...settings }), tailwindcss()],
    resolve: { alias: { '@shop': fileURLToPath(new URL(`./${SHOP_DIR}`, import.meta.url)) } },
  },
  security: {
    // Astro writes a <meta> Content-Security-Policy with hashes for every
    // script and style it emits, so no 'unsafe-inline' is needed. Amplify
    // cannot add response headers to a static site, so this is our CSP.
    csp: {
      scriptDirective: { hashes: [headInitHash] },
      directives: [
        "default-src 'self'",
        // blob: a photo that was just picked, before it is sent.
        `img-src ${["'self'", 'data:', 'blob:', ...photosOrigin].join(' ')}`,
        "font-src 'self'",
        `connect-src ${["'self'", ...backendOrigins, ...photosOrigin].join(' ')}`,
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        'upgrade-insecure-requests',
      ],
    },
  },
});
