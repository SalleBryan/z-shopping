// Writes a shop's theme.css from the one colour in its shop.json (themeSeed):
//   pnpm shop:theme <shop> [--force]
// How its colours are made is in src/lib/theme.mjs. An existing theme.css is
// only replaced with --force, since a shop may have adjusted it by hand.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { themeCss } from '../src/lib/theme.mjs';

const [id, ...flags] = process.argv.slice(2);
const dir = `src/shops/${id}`;
if (!id || !existsSync(`${dir}/shop.json`)) throw new Error('Usage: pnpm shop:theme <shop> [--force], with <shop> a folder in web/src/shops');
if (existsSync(`${dir}/theme.css`) && !flags.includes('--force')) throw new Error(`${dir}/theme.css exists; add --force to replace it`);

const { name, themeSeed } = JSON.parse(readFileSync(`${dir}/shop.json`, 'utf8'));
writeFileSync(`${dir}/theme.css`, themeCss(themeSeed, `${name}'s colours, generated from ${themeSeed} by pnpm shop:theme.`));
console.log(`Wrote ${dir}/theme.css`);
