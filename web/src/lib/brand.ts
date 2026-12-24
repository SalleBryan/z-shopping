// The shop's look as its staff change it: which emblem and colours are shown
// while they choose, before anything is published. How both are drawn is in
// emblem.mjs and theme.mjs, which the site's build uses too.
import settingsJson from '@/data/settings.json';
import { drawEmblem, type Emblem } from '@/lib/emblem.mjs';
import type { Localized } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { readTheme, themeOf } from '@/lib/theme.mjs';
// As the shop was set up, whatever it published since (published.mjs).
import drawnEmblem from '@shop/emblem.svg?drawn&raw';
import drawnTheme from '@shop/theme.css?drawn&raw';
import shopFile from '@shop/shop.json?raw';

export type { Emblem };
export const { frames, grounds, metals, letters: mostLetters, pictureSmall } = settingsJson.fields['shop.emblem'];
export const { max: longestName } = settingsJson.fields['shop.name'];
export const { max: longestWord } = settingsJson.fields['shop.wordmark'];

/** The colour the shop was set up with. */
export const firstSeed = (JSON.parse(shopFile) as { themeSeed: string }).themeSeed.toUpperCase();
/** The colours to choose from at once: the shop's own first, when it is not one of them. */
export const shades: { id: string; hex: string }[] = (() => {
  const { shades: all } = settingsJson.fields['shop.themeSeed'];
  return all.some((x) => x.hex === firstSeed) ? all : [{ id: 'own', hex: firstSeed }, ...all];
})();
/** The names the shop had: the one published, and the one it was set up with. */
const names = [shop.name, (JSON.parse(shopFile) as { name: string }).name];
/** A name the shop no longer has that its description still gives. */
export const oldNameIn = (texts: Localized, name: string) => names.find((old) => old !== name.trim() && Object.values(texts).some((text) => text.includes(old)));

export const shadeOf = (hex: string) => shades.find((x) => x.hex === hex.toUpperCase());

/** Every colour of the shop drawn from this one, to be set on what shows it. */
export const lookOf = (seed: string): Record<string, string> => Object.fromEntries(seed.toUpperCase() === firstSeed ? readTheme(drawnTheme) : themeOf(seed));

/** The emblem as a drawing; null is the one the shop was set up with. */
export const emblemOf = (emblem: Emblem | null, seed: string, sent: Record<string, string>) => (emblem ? drawEmblem(emblem, seed, 'photo' in emblem ? sent[emblem.photo] : '') : drawnEmblem);

/** Letters for a start: the first of each word of the name, two at most. */
export function initials(name: string): string {
  const words = name.split(/[^\p{L}\p{Nd}]+/u).filter(Boolean);
  return words.slice(0, 2).map((w) => [...w][0]!.toLocaleUpperCase()).join('');
}
/** What may stand in an emblem, of what was typed. */
export const lettersIn = (text: string) => [...text].filter((c) => /[\p{L}\p{Nd}&]/u.test(c)).slice(0, mostLetters).join('');
