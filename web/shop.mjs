// Which shop this build is for. One codebase serves every shop: SHOP names a
// folder in src/shops/, and that folder holds all that is particular to it
// (identity, plan, theme, catalogue, stock, delivery, home page, public files).
// Read by the Astro, content and test configs; pages and islands import the
// same folder as "@shop/...".
import { existsSync, readFileSync, readdirSync } from 'node:fs';

export const SHOP_ID = process.env.SHOP || 'z-shopping';
/** The shop's folder, relative to web/ (where Astro and Vitest run). */
export const SHOP_DIR = `src/shops/${SHOP_ID}`;

if (!existsSync(`${SHOP_DIR}/shop.json`)) {
  throw new Error(`SHOP is "${SHOP_ID}", but ${SHOP_DIR}/shop.json does not exist. Shops: ${readdirSync('src/shops').join(', ')}`);
}

/** @type {import('./src/lib/shop').Shop} */
export const shop = JSON.parse(readFileSync(`${SHOP_DIR}/shop.json`, 'utf8'));
