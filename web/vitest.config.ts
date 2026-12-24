import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { SHOP_DIR } from './shop.mjs';

// Unit tests for plain TypeScript modules in src/lib (no Astro or browser needed).
export default defineConfig({
  resolve: {
    alias: {
      '@shop': fileURLToPath(new URL(`./${SHOP_DIR}`, import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // The shop's colours are read as they are written; other styles are left out.
  test: { include: ['src/**/*.test.ts'], css: { include: [/theme\.css/] } },
});
