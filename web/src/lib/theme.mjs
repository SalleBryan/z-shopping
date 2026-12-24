// A shop's colours, all drawn from one (themeSeed in its shop.json). Used by
// pnpm shop:theme, which writes them to theme.css, by the build when the shop
// chose another colour since (published.mjs), and by the page where it does.
//
// The Material roles come from Google's material-color-utilities (tonal spot
// scheme). The house colours around them (brand accent, sand card, night and
// the dark panel) keep the tone and strength of the original design and take
// the seed's hue. A colour with next to no hue, such as black or silver, makes
// a shop in black and white.
import { Hct, MaterialDynamicColors, SchemeMonochrome, SchemeTonalSpot, argbFromHex, hexFromArgb } from '@material/material-color-utilities';

const ROLES = /** @type {const} */ ([
  'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer',
  'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
  'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer',
  'error', 'onError', 'errorContainer', 'onErrorContainer', 'surface', 'onSurface', 'onSurfaceVariant',
  'surfaceContainerLowest', 'surfaceContainerLow', 'surfaceContainer', 'surfaceContainerHigh', 'surfaceContainerHighest',
  'inverseSurface', 'inverseOnSurface', 'inversePrimary', 'outline', 'outlineVariant',
]);
/** Below this much colour (HCT chroma) a seed counts as grey: the eye sees no hue in it. */
export const GREY = 6;
const kebab = (/** @type {string} */ s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const read = (/** @type {string} */ seed) => Hct.fromInt(argbFromHex(seed));

/** Whether the colour makes a shop in black and white. @param {string} seed */
export const isGrey = (seed) => read(seed).chroma < GREY;

/**
 * Colours of the seed's hue: how strong, how light (0 to 100), and by how many degrees the hue is turned.
 * @param {string} seed
 * @returns {(chroma: number, tone: number, turn?: number) => string}
 */
export function shadesOf(seed) {
  const { hue, chroma: own } = read(seed);
  return (chroma, tone, turn = 0) => hexFromArgb(Hct.from((hue + turn + 360) % 360, own < GREY ? 0 : chroma, tone).toInt());
}

/** Every colour variable of theme.css with its value, light and dark. @param {string} seed @returns {[name: string, value: string][]} */
export function themeOf(seed) {
  const Scheme = isGrey(seed) ? SchemeMonochrome : SchemeTonalSpot;
  const [light, dark] = [new Scheme(read(seed), false, 0), new Scheme(read(seed), true, 0)];
  const shade = shadesOf(seed);
  const pair = (/** @type {number} */ chroma, /** @type {number} */ l, /** @type {number} */ d) => `light-dark(${shade(chroma, l)}, ${shade(chroma, d)})`;
  return [
    ...ROLES.map((r) => /** @type {[string, string]} */ ([`--md-${kebab(r)}`, `light-dark(${hexFromArgb(MaterialDynamicColors[r].getArgb(light))}, ${hexFromArgb(MaterialDynamicColors[r].getArgb(dark))})`])),
    ['--md-scrim', '#000000'],
    ['--brand', pair(20, 48, 71)],
    ['--brand-sand', pair(11, 87, 21)],
    ['--brand-on-sand', pair(13, 26, 91)],
    ['--brand-inset', 'light-dark(#ffffff, rgb(255 255 255 / 0.55))'],
    ['--brand-sand-raised', `light-dark(rgb(255 255 255 / 0.6), ${shade(14, 30)})`],
    ['--brand-on-sand-raised', pair(18, 40, 85)],
    ['--night', shade(5, 5)],
    ['--on-night', shade(5, 93)],
    ['--panel-1', shade(9, 10)],
    ['--panel-2', shade(15, 17)],
    ['--panel-3', shade(26, 31)],
    ['--panel-glow', shade(34, 48)],
    // Chart colours stay apart by hue as well as tone, on the dark panel.
    ['--panel-chart-1', shade(42, 79)],
    ['--panel-chart-2', shade(18, 86)],
    ['--panel-chart-3', shade(34, 80, -75)],
    ['--panel-chart-4', shade(36, 68, 75)],
    ['--panel-chart-5', shade(5, 93)],
  ];
}

/** theme.css. @param {string} seed @param {string} about what the file says of itself */
export const themeCss = (seed, about) => `/* ${about} */\n:root {\n${themeOf(seed).map(([name, value]) => `  ${name}: ${value};`).join('\n')}\n}\n`;

/** The colour variables a theme.css sets. @param {string} css @returns {[name: string, value: string][]} */
export const readTheme = (css) => [...css.matchAll(/^\s*(--[\w-]+):\s*(.+);$/gm)].map(([, name, value]) => [/** @type {string} */ (name), /** @type {string} */ (value)]);
