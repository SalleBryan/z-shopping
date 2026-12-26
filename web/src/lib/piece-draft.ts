// What a product is: its name, texts, photos, colours and sizes. Staff edit
// them in a draft that only they see, and publish it. The API keeps the drafts
// (infra/functions/pieces.py) and checks them again, by the limits in
// src/data/catalogue.json.
import rulesJson from '@/data/catalogue.json';
import { DEFAULT_LOCALE, LOCALES, MESSAGES, pick, type Localized } from '@/lib/i18n';
import { tidyMeasures, wrongMeasures, type Measures } from '@/lib/measures';
import type { ProductFacts, ShopProduct } from '@/lib/products';
import { same } from '@/lib/same';

/** A text in each language of the shop; '' where it is not written yet. */
export type Words = Record<string, string>;
/** One of the shop's own files, or one that was sent. The first photo is the one lists show. */
export interface Photo {
  src?: string;
  photo?: string;
  /** What it shows, for those who cannot see it; the product's name and colour when left out. */
  alt?: Words;
  color?: string;
}
export interface Shade {
  id: string;
  label: Words;
  hex: string;
}
export interface Piece {
  name: Words;
  description: Words;
  brand: string;
  category: string;
  subcategory: string;
  colors: Shade[];
  sizes: string[];
  images: Photo[];
  tag: string;
  /** What each size measures (src/lib/measures.ts); left out while nobody has measured it. */
  measures?: Measures;
}
/** What a list shows of a product, in place of what the page was built with. */
export type Card = Pick<Piece, 'name' | 'brand' | 'category' | 'subcategory'> & { image?: Photo };
/** A product with everything there is to edit. */
export interface Editing {
  id: string;
  /** As it is in the shop; not there for a product that was never published. */
  live?: Piece;
  draft?: { content: Piece; price?: number; rev: string; at: string; by: string };
  /** Where to see each photo that was sent. */
  photos: Record<string, string>;
}
/** `rev` is the draft they were looking at: it is refused when that is no longer the draft. */
export type PieceAction =
  | { do: 'draft'; id?: string; rev?: string; content: Piece; price?: number }
  | { do: 'discard'; id: string }
  | { do: 'restore'; id: string; edition: number }
  | { do: 'publish'; id: string; rev: string };
export interface Opened {
  product: ShopProduct;
  piece: Editing;
}

export const limits: {
  name: number;
  nameLeast: number;
  description: number;
  descriptionLeast: number;
  colorName: number;
  colorsMost: number;
  sizesMost: number;
  photosMost: number;
  photoBytes: number;
  photoSide: number;
  photoSmall: number;
  maxPrice: number;
  sizes: Record<string, string[]>;
  colors: { id: string; hex: string }[];
  tags: string[];
} = rulesJson;

export const FIELDS = ['name', 'description', 'brand', 'category', 'subcategory', 'colors', 'sizes', 'images', 'tag', 'measures'] as const;
export type PieceField = (typeof FIELDS)[number];

export const words = (value: Localized | undefined = ''): Words => Object.fromEntries(LOCALES.map(({ id }) => [id, typeof value === 'string' ? value : (value[id] ?? '')]));
export const emptyPiece = (): Piece => ({ name: words(), description: words(), brand: '', category: '', subcategory: '', colors: [], sizes: [], images: [], tag: '' });
/** Nothing in it yet, so there is nothing to keep. */
export const untouched = (p: Piece) => same(p, emptyPiece());

/** One product of the shop's products.json, in this shape. */
export function pieceOf(p: { name: Localized; description: Localized; brand: string; category: string; subcategory: string; colors: { id: string; label: Localized; hex: string }[]; sizes: string[]; images: { src?: string; photo?: string; alt?: Localized; color?: string }[]; tag?: string; measures?: Measures }): Piece {
  return {
    name: words(p.name),
    description: words(p.description),
    brand: p.brand,
    category: p.category,
    subcategory: p.subcategory,
    colors: p.colors.map((c) => ({ id: c.id, label: words(c.label), hex: c.hex.toLowerCase() })),
    sizes: [...p.sizes],
    images: p.images.map(({ alt, ...i }) => ({ ...i, ...(alt ? { alt: words(alt) } : {}) })),
    tag: p.tag ?? '',
    ...(p.measures ? { measures: p.measures } : {}),
  };
}

const line = (text: string) => text.trim().split(/\s+/).filter(Boolean).join(' ');
const each = (w: Words, clean: (text: string) => string): Words => Object.fromEntries(LOCALES.map(({ id }) => [id, clean(w[id] ?? '')]));
/** As the API keeps it: no stray spaces, no photo of a colour that is gone, and no measurement that is of another kind or makes no sense. */
export function tidy({ measures: _, ...p }: Piece): Piece {
  const measures = tidyMeasures({ ...p, measures: _ });
  const ids = new Set(p.colors.map((c) => c.id));
  return {
    ...p,
    name: each(p.name, line),
    description: each(p.description, (text) => text.trim().split('\n').map(line).join('\n')),
    colors: p.colors.map((c) => ({ id: c.id, label: each(c.label, line), hex: c.hex })),
    images: p.images.map(({ color, ...i }) => ({ ...i, ...(color && ids.has(color) ? { color } : {}) })),
    ...(measures ? { measures } : {}),
  };
}

/** A name or a description that says something. */
export const longEnough = (field: 'name' | 'description', text = '') => text.trim().length >= limits[`${field}Least`];

export type Lack = PieceField | 'price';
/** What it cannot be published without, in the order it is asked for. */
export function missing(p: Piece, price?: number, isNew = false): Lack[] {
  const lacks: [Lack, boolean][] = [
    ['images', !p.images.length],
    ['name', !LOCALES.every(({ id }) => longEnough('name', p.name[id]))],
    ['category', !p.category],
    ['subcategory', !!p.category && !p.subcategory],
    ['brand', !p.brand],
    ['description', !LOCALES.every(({ id }) => longEnough('description', p.description[id]))],
    ['colors', !p.colors.length],
    ['sizes', !p.sizes.length],
    ['price', isNew && !price],
    // Nobody has to give any, but one that is given has to be right.
    ['measures', wrongMeasures(p)],
  ];
  return lacks.filter(([, lacking]) => lacking).map(([what]) => what);
}
/** The steps of the editor, and the one where each part is filled in. */
export const STEPS = ['photos', 'texts', 'choices', 'measures', 'publish'] as const;
export type Step = (typeof STEPS)[number];
export const STEP_OF: Record<Lack, Step> = { images: 'photos', name: 'texts', description: 'texts', brand: 'texts', category: 'texts', subcategory: 'texts', tag: 'texts', colors: 'choices', sizes: 'choices', price: 'choices', measures: 'measures' };
/** How far someone may go: up to the first step that still lacks something. */
export const furthest = (lacks: Lack[]): Step => STEPS.find((s) => lacks.some((what) => STEP_OF[what] === s)) ?? 'publish';

export const changedIn = (live: Piece, now: Piece): PieceField[] => FIELDS.filter((f) => !same(live[f], now[f]));

/** The colours on offer, named in every language of the shop. */
export const palette: Shade[] = limits.colors.map(({ id, hex }) => ({ id, hex, label: Object.fromEntries(LOCALES.map((l) => [l.id, MESSAGES[l.id]?.[`color.${id}`] ?? id])) }));
const slug = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
/** A colour of the shop's own, with an id none of the others has. */
export function newShade(label: Words, hex: string, others: Shade[]): Shade {
  const base = slug(label[DEFAULT_LOCALE] ?? '') || 'color';
  let id = base;
  for (let n = 2; others.some((c) => c.id === id); n++) id = `${base}-${n}`;
  return { id, label: each(label, line), hex: hex.toLowerCase() };
}

/** The sizes to choose from in a department, with those the product has already. */
export const sizesFor = (category: string, own: string[]) => [...new Set([...(limits.sizes[category] ?? []), ...own])];
const WHOLE = 'one-size';
/** With one more size, or without it, in the order of the department; "one size" goes with no other. */
export function withSize(category: string, sizes: string[], size: string): string[] {
  if (sizes.includes(size)) return sizes.filter((s) => s !== size);
  const next = size === WHOLE ? [WHOLE] : [...sizes.filter((s) => s !== WHOLE), size];
  const order = sizesFor(category, next);
  return next.sort((a, b) => order.indexOf(a) - order.indexOf(b));
}
/** In another department: its first kind is not picked for them, and sizes it does not have are let go. */
export function inDepartment(p: Piece, category: string): Piece {
  if (p.category === category) return p;
  const offered = limits.sizes[category] ?? [];
  const sizes = p.sizes.filter((s) => offered.includes(s));
  return { ...p, category, subcategory: '', sizes: sizes.length ? sizes : offered.length === 1 ? [...offered] : [] };
}
/** A photo in another place of the row. */
export function movedTo<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(Math.max(0, Math.min(list.length - 1, to)), 0, ...next.splice(from, 1));
  return next;
}
export const photoKey = (i: Photo) => i.photo ?? i.src ?? '';

export interface Department {
  id: string;
  label: string;
  kinds: { id: string; label: string }[];
}
/** What the list says of a product someone added or edited since the page was built. */
export function factsOf(id: string, card: Card, locale: string, departments: Department[], brands: { id: string; label: string }[], see: (p: Photo) => string | undefined): ProductFacts {
  const department = departments.find((d) => d.id === card.category);
  const image = card.image && see(card.image);
  return {
    id,
    name: pick(card.name, locale) || Object.values(card.name).find(Boolean) || '',
    brandName: brands.find((b) => b.id === card.brand)?.label ?? '',
    category: card.category,
    subcategory: department?.kinds.find((k) => k.id === card.subcategory)?.label ?? '',
    keywords: department ? [department.label] : [],
    ...(image ? { image } : {}),
  };
}
