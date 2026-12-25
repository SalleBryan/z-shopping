// Writes the folder of a new shop, from its answers (../new-shop.mjs).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { filesOf, SILKS, silk } from '../new-shop.mjs';

/** From web/. @param {string} id */
export const folderOf = (id) => `src/shops/${id}`;

/**
 * @param {import('../new-shop.mjs').Answers} answers which have no problem
 * @param {Record<string, string>} more files beside the ones every shop has
 * @returns {Promise<{ languages: string[] }>}
 */
export async function writeShop(answers, more = {}) {
  const dir = folderOf(answers.id);
  const files = { ...filesOf(answers), ...more };
  const { themeSeed, locales } = JSON.parse(/** @type {string} */ (files['shop.json']));
  /** Astro's own. @type {typeof import('sharp')} */
  const sharp = createRequire(createRequire(import.meta.url).resolve('astro/package.json'))('sharp');
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    await Promise.all(SILKS.map(({ file, ...size }) => sharp(silk(themeSeed, size), { raw: { width: size.width, height: size.height, channels: 3 } }).webp({ quality: 97, smartSubsample: true }).toFile(join(dir, file))));
  } catch (e) {
    // Half a shop would stop every command that lists them.
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return { languages: locales.map((/** @type {{ id: string }} */ l) => l.id) };
}
