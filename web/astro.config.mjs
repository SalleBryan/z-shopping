// @ts-check
import { defineConfig } from 'astro/config';
import preact from '@astrojs/preact';
import icon from 'astro-icon';
import tailwindcss from '@tailwindcss/vite';

// Static output: Amplify Hosting serves the built `dist/` folder.
export default defineConfig({
  site: 'https://z-shopping.example.com',
  integrations: [preact(), icon()],
  // No Markdown code blocks here, and Shiki's inline styles would break the CSP.
  markdown: { syntaxHighlight: false },
  vite: {
    plugins: [tailwindcss()],
  },
  security: {
    // Astro writes a <meta> Content-Security-Policy with hashes for every
    // script and style it emits, so no 'unsafe-inline' is needed. Amplify
    // cannot add response headers to a static site, so this is our CSP.
    csp: {
      directives: [
        "default-src 'self'",
        "img-src 'self' data:",
        "font-src 'self'",
        // Add the API Gateway and Cognito origins here when the backend is wired in.
        "connect-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
        'upgrade-insecure-requests',
      ],
    },
  },
});
