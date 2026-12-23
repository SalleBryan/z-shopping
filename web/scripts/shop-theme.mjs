// Writes a shop's theme.css from the one colour in its shop.json (themeSeed):
//   pnpm shop:theme <shop> [--force]
// The Material roles come from Google's material-color-utilities (tonal spot
// scheme). The house colours around them (brand accent, sand card, night and
// the dark panel) keep the tone and strength of the original design and take
// the seed's hue. An existing theme.css is only replaced with --force, since a
// shop may have adjusted it by hand.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Hct, MaterialDynamicColors, SchemeTonalSpot, argbFromHex, hexFromArgb } from '@material/material-color-utilities';

const [id, ...flags] = process.argv.slice(2);
const dir = `src/shops/${id}`;
if (!id || !existsSync(`${dir}/shop.json`)) throw new Error('Usage: pnpm shop:theme <shop> [--force], with <shop> a folder in web/src/shops');
if (existsSync(`${dir}/theme.css`) && !flags.includes('--force')) throw new Error(`${dir}/theme.css exists; add --force to replace it`);

const { name, themeSeed } = JSON.parse(readFileSync(`${dir}/shop.json`, 'utf8'));
const seed = Hct.fromInt(argbFromHex(themeSeed));
const [light, dark] = [false, true].map((isDark) => new SchemeTonalSpot(seed, isDark, 0));
const ROLES = [
  'primary', 'onPrimary', 'primaryContainer', 'onPrimaryContainer',
  'secondary', 'onSecondary', 'secondaryContainer', 'onSecondaryContainer',
  'tertiary', 'onTertiary', 'tertiaryContainer', 'onTertiaryContainer',
  'error', 'onError', 'errorContainer', 'onErrorContainer', 'surface', 'onSurface', 'onSurfaceVariant',
  'surfaceContainerLowest', 'surfaceContainerLow', 'surfaceContainer', 'surfaceContainerHigh', 'surfaceContainerHighest',
  'inverseSurface', 'inverseOnSurface', 'inversePrimary', 'outline', 'outlineVariant',
];
const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const role = (r, scheme) => hexFromArgb(MaterialDynamicColors[r].getArgb(scheme));
/** A colour of the seed's hue, turned by `turn` degrees. */
const tone = (chroma, t, turn = 0) => hexFromArgb(Hct.from((seed.hue + turn + 360) % 360, chroma, t).toInt());
const pair = (chroma, l, d) => `light-dark(${tone(chroma, l)}, ${tone(chroma, d)})`;

const lines = [
  ...ROLES.map((r) => `--md-${kebab(r)}: light-dark(${role(r, light)}, ${role(r, dark)});`),
  '--md-scrim: #000000;',
  `--brand: ${pair(20, 48, 71)};`,
  `--brand-sand: ${pair(11, 87, 21)};`,
  `--brand-on-sand: ${pair(13, 26, 91)};`,
  '--brand-inset: light-dark(#ffffff, rgb(255 255 255 / 0.55));',
  `--brand-sand-raised: light-dark(rgb(255 255 255 / 0.6), ${tone(14, 30)});`,
  `--brand-on-sand-raised: ${pair(18, 40, 85)};`,
  `--night: ${tone(5, 5)};`,
  `--on-night: ${tone(5, 93)};`,
  `--panel-1: ${tone(9, 10)};`,
  `--panel-2: ${tone(15, 17)};`,
  `--panel-3: ${tone(26, 31)};`,
  `--panel-glow: ${tone(34, 48)};`,
  // Chart colours stay apart by hue as well as tone, on the dark panel.
  `--panel-chart-1: ${tone(42, 79)};`,
  `--panel-chart-2: ${tone(18, 86)};`,
  `--panel-chart-3: ${tone(34, 80, -75)};`,
  `--panel-chart-4: ${tone(36, 68, 75)};`,
  `--panel-chart-5: ${tone(5, 93)};`,
];
writeFileSync(`${dir}/theme.css`, `/* ${name}'s colours, generated from ${themeSeed} by pnpm shop:theme. */\n:root {\n${lines.map((l) => `  ${l}`).join('\n')}\n}\n`);
console.log(`Wrote ${dir}/theme.css`);
