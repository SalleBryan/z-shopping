// The emblem of a shop that chose one of its own instead of the drawing it was
// set up with (emblem.svg): its letters, or its logo, in a ready-made frame
// (src/data/emblem-frames.json). Drawn by the build (published.mjs) and by the
// page where it is chosen. The colours are written out, since the browser's
// tab shows the file apart from the site and its theme.
import frames from '../data/emblem-frames.json' with { type: 'json' };
import { shadesOf } from './theme.mjs';

/**
 * As a shop keeps it. `fill`: the picture fills the frame, instead of standing whole inside it.
 * @typedef {{ frame: string, ground: string, metal: string } & ({ letters: string } | { photo: string, fill: boolean })} Emblem
 */

/** The hues gold and silver are drawn from; `shade` takes the shop's own colour. */
const METALS = { gold: '#b98d3e', silver: '#8a8a8a' };
/** How wide a capital of the display face is, as a part of its size; most are as wide as the last one. */
const WIDTHS = Object.entries({ 'IJ1il': 0.36, 'MW&mw': 0.94, 'DGHNOQU': 0.78 });
const USUAL = 0.66;
/** And how tall. */
const TALL = 0.63;
const wide = (/** @type {string} */ letters) => [...letters].reduce((sum, c) => sum + (WIDTHS.find(([all]) => all.includes(c))?.[1] ?? USUAL), 0);
const round = (/** @type {number} */ n) => Math.round(n * 10) / 10;

/** The largest size at which the letters stay in the room they have. @param {string} letters @param {[number, number]} room */
export const sizeOf = (letters, [width, height]) => round(Math.min(width / wide(letters), height / TALL));

const ESCAPES = /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' });
const escaped = (/** @type {string} */ text) => text.replace(/[&<>"]/g, (c) => ESCAPES[c] ?? c);

/**
 * @param {Emblem} emblem
 * @param {string} seed the shop's colour
 * @param {string} [picture] where its photo is
 */
export function drawEmblem(emblem, seed, picture = '') {
  const frame = frames.frames.find((f) => f.id === emblem.frame) ?? /** @type {(typeof frames.frames)[number]} */ (frames.frames[0]);
  const { room, drop } = /** @type {{ room: [number, number], drop: number }} */ (/** @type {unknown} */ (frame));
  const dark = emblem.ground === 'dark';
  const metal = shadesOf(METALS[/** @type {keyof typeof METALS} */ (emblem.metal)] ?? seed);
  // Light on dark, and deep enough to be read on light.
  const [bright, middle, deep] = dark ? [metal(26, 86), metal(38, 68), metal(36, 50)] : [metal(38, 58), metal(38, 44), metal(34, 30)];
  const ground = shadesOf(seed)(5, dark ? 7 : 97);
  const centre = 50 + drop;
  let inside;
  if ('letters' in emblem) {
    const size = sizeOf(emblem.letters, room);
    inside = `<text x="50" y="${round(centre + (size * TALL) / 2)}" text-anchor="middle" font-family="'Cormorant Garamond Variable', 'Cormorant Garamond', Cambria, Georgia, serif" font-weight="600" font-size="${size}" fill="url(#metal)">${escaped(emblem.letters)}</text>`;
  } else {
    const side = Math.max(...room);
    const [x, y, w, h] = emblem.fill ? [0, 0, 100, 100] : [50 - side / 2, centre - side / 2, side, side];
    inside = `<image href="${escaped(picture)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${emblem.fill ? 'slice' : 'meet'}" clip-path="url(#inside)"/>`;
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs>' +
    `<linearGradient id="metal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bright}"/><stop offset=".5" stop-color="${middle}"/><stop offset="1" stop-color="${deep}"/></linearGradient>` +
    `<clipPath id="inside"><path d="${frame.inner}"/></clipPath></defs>` +
    `<path d="${frame.outer}" fill="${ground}" stroke="url(#metal)" stroke-width="2" stroke-linejoin="round"/>${inside}` +
    `<path d="${frame.inner}" fill="none" stroke="url(#metal)" stroke-width="1.1"/></svg>`
  );
}
