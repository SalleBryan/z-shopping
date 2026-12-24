// The home page: what the shop shows on it, in which order, and with which
// photos and products. What a shop starts with is in its home.json; it changes
// that by itself in the settings (src/data/settings.json has the limits).
import taxonomy from '@/data/taxonomy.json';
import type { I18n, Localized } from '@/lib/i18n';
import { same } from '@/lib/same';

/** What stands below the opening. */
export type SectionId = 'departments' | 'featured' | 'brands' | 'editorial' | 'showcase';
/** One of the site's own files, or one that was sent. */
export type HomePhoto = { src: string } | { photo: string };

export interface Cover<Image = HomePhoto> {
  category: string;
  /** The few words over the title. */
  eyebrow: Localized;
  /** Without them, the department's own title and words. */
  title?: Localized;
  text?: Localized;
  image: Image;
  /** Which part of the photo stays in view when the frame is wider than it. */
  focus: 'top' | 'center' | 'bottom';
  /** What the photo shows, for those who cannot see it; the department's name when left out. */
  alt?: Localized;
}
export interface Tile<Image = HomePhoto> {
  category: string;
  image: Image;
  alt?: Localized;
}
export interface Featured {
  title: Localized;
  note?: Localized;
  pieces: string[];
}
export interface Editorial {
  title: Localized;
  category: string;
  pieces: string[];
}
export interface Home<Image = HomePhoto> {
  sections: SectionId[];
  cover: Cover<Image>;
  tiles: Tile<Image>[];
  /** Nothing in a shop that has not picked one yet, like the pieces below: the page then picks. */
  spotlight?: string;
  featured: Featured;
  editorial: Editorial;
  showcase: string;
}

/** What the page needs to know of a product. */
interface Sold {
  id: string;
  category: string;
  hidden?: boolean;
}
export interface Shown<P extends Sold> {
  /** The departments to link to: one with nothing on sale gives its place to the fullest one not on the page yet. */
  cover: string;
  tiles: string[];
  spotlight?: P;
  featured: P[];
  editorial: P[];
  editorialCategory: string;
  /** Nothing when its department has nothing on sale. */
  showcase?: string;
}

/** As many as it shows by itself. */
const UNPICKED = 8;

/**
 * What the home page shows of what was picked. A product that is off sale
 * leaves its place to the next featured one, then to any other, and no
 * department is shown that has nothing to sell. A shop that picked nothing
 * yet shows the first products it has.
 */
export function onSale<P extends Sold>(home: Pick<Home<unknown>, 'spotlight' | 'showcase' | 'featured' | 'editorial'> & { cover: { category: string }; tiles: { category: string }[] }, products: P[]): Shown<P> {
  const all = products.filter((p) => !p.hidden);
  const find = (id?: string) => all.find((p) => p.id === id);
  const featured = home.featured.pieces.length ? home.featured.pieces.map(find).filter((p) => p !== undefined) : all.slice(0, UNPICKED);
  const picked = [home.spotlight, ...home.editorial.pieces];
  const spare = [...new Set([...featured, ...all])].filter((p) => !picked.includes(p.id));
  const place = (id?: string) => find(id) ?? spare.shift();
  const spotlight = place(home.spotlight);
  const editorial = home.editorial.pieces.map(place).filter((p) => p !== undefined);

  const count = (id: string) => all.filter((p) => p.category === id).length;
  const fullest = [...new Set(all.map((p) => p.category))].sort((a, b) => count(b) - count(a));
  const linked = [home.cover.category, ...home.tiles.map((x) => x.category)].filter(count);
  const department = (id: string) => {
    if (count(id) || !fullest.length) return id;
    const other = fullest.find((c) => !linked.includes(c)) ?? fullest[0]!;
    linked.push(other);
    return other;
  };
  return {
    cover: department(home.cover.category),
    tiles: home.tiles.map((x) => department(x.category)),
    ...(spotlight ? { spotlight } : {}),
    featured,
    editorial,
    editorialCategory: department(home.editorial.category),
    ...(count(home.showcase) ? { showcase: home.showcase } : {}),
  };
}

/** A text is missing in a language: always when it has to be there, and when it may be left out, only if another language has it. */
export const lackingWords = (value: Record<string, string>, language: string, optional = false) => !value[language]?.trim() && (!optional || Object.values(value).some((v) => v.trim()));

/** What changed in one of the home page's settings, line by line; undefined for the others. */
export function homeChanges(field: string, before: unknown, after: unknown, { t, l }: Pick<I18n, 't' | 'l'>): string[] | undefined {
  if (!field.startsWith('home.')) return undefined;
  const say = (key: string, vars: Record<string, string | number> = {}) => t(`settings.home.change.${key}`, vars);
  const department = (id: string) => say('department', { name: l(taxonomy.find((c) => c.id === id)?.label) || id });
  const [was, now] = [before, after] as [Record<string, unknown>, Record<string, unknown>];
  const differs = (...keys: string[]) => keys.some((k) => !same(was[k], now[k]));
  const order = (a: string[], b: string[]) => same([...a].sort(), [...b].sort()) && !same(a, b);
  switch (field) {
    case 'home.cover':
      return [
        ...(differs('image') ? [say('photo')] : []),
        ...(differs('focus') ? [say('focus', { part: t(`settings.home.focus.${now.focus as string}`) })] : []),
        ...(differs('category') ? [department(now.category as string)] : []),
        ...(differs('eyebrow', 'title', 'text') ? [say('words')] : []),
        ...(differs('alt') ? [say('alt')] : []),
      ];
    case 'home.tiles':
      return (after as Tile[]).flatMap((x, i) => {
        const old = (before as Tile[])[i];
        const name = t(`settings.home.part.${i ? 'second' : 'first'}`);
        const lines = [...(same(old?.image, x.image) ? [] : [say('photo')]), ...(old?.category === x.category ? [] : [department(x.category)]), ...(same(old?.alt, x.alt) ? [] : [say('alt')])];
        return lines.map((line) => say('of', { part: name, line }));
      });
    case 'home.sections': {
      const [a, b] = [before, after] as string[][] as [string[], string[]];
      const name = (id: string) => t(`settings.home.sections.${id}`);
      const both = (x: string[], y: string[]) => x.filter((id) => y.includes(id));
      return [...b.filter((id) => !a.includes(id)).map((id) => say('shown', { name: name(id) })), ...a.filter((id) => !b.includes(id)).map((id) => say('hidden', { name: name(id) })), ...(order(both(a, b), both(b, a)) ? [say('order')] : [])];
    }
    case 'home.spotlight':
      return [say('piece')];
    case 'home.showcase':
      return [department(after as string)];
    default: {
      const [a, b] = [was.pieces, now.pieces] as [string[], string[]];
      return [...(differs('title', 'note') ? [say('words')] : []), ...(differs('category') ? [department(now.category as string)] : []), ...(same(a, b) ? [] : [order(a, b) ? say('order') : say('pieces', { count: b.length })])];
    }
  }
}
