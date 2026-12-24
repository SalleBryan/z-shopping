import { Hct, argbFromHex } from '@material/material-color-utilities';
import { describe, expect, it } from 'vitest';
import framesJson from '@/data/emblem-frames.json';
import { emblemOf, firstSeed, frames, initials, lettersIn, lookOf, oldNameIn, shades } from '@/lib/brand';
import { drawEmblem, sizeOf } from '@/lib/emblem.mjs';
import { isGrey, readTheme, themeCss, themeOf } from '@/lib/theme.mjs';
import { dressed } from '../../published.mjs';
import drawnTheme from '@shop/theme.css?raw';

const LOOK = { frame: 'circle', ground: 'dark', metal: 'gold' };
const tone = (hex: string) => Hct.fromInt(argbFromHex(hex)).tone;
/** The contrast of WCAG 2. */
const contrast = (a: string, b: string) => {
  const y = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [y(a), y(b)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe('the colours drawn from one', () => {
  const pairs = [['--md-on-primary', '--md-primary'], ['--md-on-surface', '--md-surface'], ['--md-on-surface-variant', '--md-surface'], ['--md-on-secondary-container', '--md-secondary-container'], ['--md-inverse-on-surface', '--md-inverse-surface'], ['--brand-on-sand', '--brand-sand']];
  it.each([...shades.map((s) => s.hex), '#FFFFFF', '#000000', '#FFFF00', '#0000FF'])('%s can be read, in light and in dark', (seed) => {
    const all = Object.fromEntries(themeOf(seed));
    const both = (name: string) => /light-dark\((#\w+), (#\w+)\)/.exec(all[name]!)!.slice(1) as [string, string];
    for (const [on, under] of pairs) for (const i of [0, 1] as const) expect(contrast(both(on!)[i], both(under!)[i]), `${on} on ${under}`).toBeGreaterThanOrEqual(4.5);
  });
  it('sets every colour the shop uses, whatever the seed', () => {
    const names = readTheme(drawnTheme).map(([name]) => name);
    expect(themeOf('#1F5C4D').map(([name]) => name)).toEqual(names);
    expect(readTheme(themeCss('#1F5C4D', 'A shop')).map(([name]) => name)).toEqual(names);
  });
  it('goes black and white for a colour without a hue', () => {
    expect(isGrey('#1C1C1C') && isGrey('#FFFFFF') && !isGrey(firstSeed)).toBe(true);
    const primary = /#\w+/.exec(Object.fromEntries(themeOf('#808080'))['--md-primary']!)![0];
    expect(new Set([1, 3, 5].map((i) => primary.slice(i, i + 2))).size).toBe(1);
  });
  it('keeps the colours adjusted by hand with the colour they were made for', () => expect(Object.entries(lookOf(firstSeed.toLowerCase()))).toEqual(readTheme(drawnTheme)));
});

it('notices the name a description still gives', () => {
  const text = { en: 'Bags, chosen by Z-Shopping.', fr: 'Des sacs.' };
  expect(oldNameIn(text, 'Maison Bryan')).toBe('Z-Shopping');
  expect(oldNameIn(text, ' Z-Shopping ')).toBeUndefined();
  expect(oldNameIn({ en: 'Bags.', fr: 'Des sacs.' }, 'Maison Bryan')).toBeUndefined();
});

describe('the emblem', () => {
  it('has a drawing for each frame on offer', () => expect(framesJson.frames.map((f) => f.id)).toEqual(frames));
  it.each(['I', 'WWW', 'H&M', 'Z'])('%s stays inside its frame', (letters) => {
    const size = sizeOf(letters, [60, 46]);
    expect(size * 0.63).toBeLessThanOrEqual(46.1);
    expect(size).toBeGreaterThan(20);
  });
  it('writes letters as text, never as markup', () => expect(drawEmblem({ ...LOOK, letters: 'H&M' }, firstSeed)).toContain('>H&amp;M</text>'));
  it('is light on dark and dark on light', () => {
    const ground = (g: string) => /<path [^>]*fill="(#\w+)"/.exec(drawEmblem({ ...LOOK, ground: g, letters: 'A' }, firstSeed).split('</defs>')[1]!)![1]!;
    expect(tone(ground('dark'))).toBeLessThan(15);
    expect(tone(ground('light'))).toBeGreaterThan(90);
  });
  it('shows a logo from where it is, whole or filling the frame', () => {
    const logo = (fill: boolean) => emblemOf({ ...LOOK, photo: 'p', fill }, firstSeed, { p: '/logo?a=1&b=2' });
    expect(logo(false)).toContain('href="/logo?a=1&amp;b=2"');
    expect(logo(false)).toContain('xMidYMid meet');
    expect(logo(true)).toContain('xMidYMid slice');
  });
  it('starts with the letters of the name', () => {
    expect([initials('Maison Sanaga'), initials('Z-Shopping'), initials('élan'), initials('A la mode'), initials('...')]).toEqual(['MS', 'ZS', 'É', 'AL', '']);
    expect(lettersIn('H & M!')).toBe('H&M');
    expect(lettersIn('ABCDE')).toBe('ABC');
  });
});

describe('the look the site is built with', () => {
  const file = { themeSeed: '#8F7456' };
  it('is the files of the shop while nothing was changed', () => {
    expect(dressed('theme.css', file, {})).toBeUndefined();
    expect(dressed('theme.css', file, { 'shop.themeSeed': '#8f7456' })).toBeUndefined();
    expect(dressed('emblem.svg', file, { 'shop.emblem': null })).toBeUndefined();
  });
  it('follows what was published', () => {
    // BaseLayout.astro reads the surface out of it for the browser's own bars.
    expect(dressed('theme.css', file, { 'shop.themeSeed': '#1F5C4D' })).toMatch(/--md-surface: light-dark\(#\w+, #\w+\)/);
    expect(dressed('emblem.svg', file, { 'shop.emblem': { ...LOOK, letters: 'MB' } })).toContain('>MB</text>');
    expect(dressed('emblem.svg', file, { 'shop.emblem': { ...LOOK, photo: 'abc', fill: true } })).toContain('href="/emblem/abc.webp"');
  });
});
