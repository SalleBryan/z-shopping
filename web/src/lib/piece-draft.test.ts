import { describe, expect, it } from 'vitest';
import { withEdited } from '../../products.mjs';
import { LOCALES, MESSAGES } from './i18n';
import { changedIn, emptyPiece, factsOf, FIELDS, furthest, inDepartment, limits, missing, movedTo, newShade, palette, pieceOf, tidy, untouched, withSize, words, type Piece } from './piece-draft';
import { inList, onItsWay } from './products';
import { same } from './same';

const full = (): Piece => ({
  ...emptyPiece(),
  name: words('Kaftan'),
  description: words('Long and light, for warm evenings.'),
  brand: 'house',
  category: 'clothing',
  subcategory: 'dresses',
  colors: [palette[0]!],
  sizes: ['S', 'M'],
  images: [{ photo: 'a' }],
});

describe('same', () => {
  it('does not mind the order of the fields, or one left out', () => {
    expect(same({ a: 1, b: [{ c: 2, d: 3 }] }, { b: [{ d: 3, c: 2 }], a: 1, e: undefined })).toBe(true);
  });
  it('minds the order of a list, and what is in it', () => {
    expect(same([1, 2], [2, 1])).toBe(false);
    expect(same({ a: [] }, { a: {} })).toBe(false);
    expect(same([1], [1, undefined])).toBe(false);
    expect(same(0, null)).toBe(false);
  });
});

describe('what a product cannot be published without', () => {
  it('is everything, for one nobody touched', () => {
    expect(untouched(emptyPiece())).toBe(true);
    expect(missing(emptyPiece(), undefined, true)).toEqual(['images', 'name', 'category', 'brand', 'description', 'colors', 'sizes', 'price']);
  });
  it('is nothing once it is filled in; the price only counts for a new one', () => {
    expect(missing(full(), 10, true)).toEqual([]);
    expect(missing(full())).toEqual([]);
    expect(missing(full(), undefined, true)).toEqual(['price']);
  });
  it('is a text in every language', () => {
    for (const { id } of LOCALES) expect(missing({ ...full(), name: { ...words('Kaftan'), [id]: ' ' } })).toEqual(['name']);
  });
  it('is a text that says something', () => {
    expect(missing({ ...full(), name: words('K'.repeat(limits.nameLeast - 1)) })).toEqual(['name']);
    expect(missing({ ...full(), description: words(`  ${'k'.repeat(limits.descriptionLeast - 1)}  `) })).toEqual(['description']);
  });
  it('holds them at the first step that lacks something', () => {
    expect(furthest(missing(emptyPiece(), undefined, true))).toBe('photos');
    expect(furthest(missing({ ...emptyPiece(), images: full().images }, undefined, true))).toBe('texts');
    expect(furthest(missing(full(), undefined, true))).toBe('choices');
    expect(furthest(missing(full()))).toBe('publish');
  });
  it('asks for the kind once there is a department', () => {
    expect(missing({ ...full(), subcategory: '' })).toEqual(['subcategory']);
  });
});

describe('measurements', () => {
  const own = { S: { chest: 520, length: 700 } };
  it('can be left out, but not wrong', () => {
    expect(missing({ ...full(), measures: own })).toEqual([]);
    expect(missing({ ...full(), measures: { S: { chest: 5 } } })).toEqual(['measures']);
    expect(furthest(['measures'])).toBe('measures');
  });
  it('are kept only for the sizes and the kind it has, and not at all when there are none', () => {
    expect(tidy({ ...full(), measures: { ...own, L: { chest: 560 } } }).measures).toEqual(own);
    expect('measures' in tidy({ ...full(), measures: { L: { chest: 560 } } })).toBe(false);
    expect('measures' in tidy(full())).toBe(false);
  });
  it('are a change of their own', () => {
    expect(changedIn(full(), { ...full(), measures: own })).toEqual(['measures']);
    expect(changedIn(full(), tidy({ ...full(), measures: undefined }))).toEqual([]);
  });
});

describe('editing', () => {
  it('tidies what was typed, and lets go of a colour that is gone', () => {
    const p = tidy({ ...full(), name: words('  Silk   kaftan '), description: words(' One.\n\n  Two  words. '), images: [{ photo: 'a', color: 'gone' }, { photo: 'b', color: palette[0]!.id }] });
    expect(p.name).toEqual(words('Silk kaftan'));
    expect(p.description).toEqual(words('One.\n\nTwo words.'));
    expect(p.images).toEqual([{ photo: 'a' }, { photo: 'b', color: palette[0]!.id }]);
  });
  it('says what changed', () => {
    expect(changedIn(full(), full())).toEqual([]);
    expect(changedIn(full(), { ...full(), tag: 'new', sizes: ['S'] })).toEqual(['sizes', 'tag']);
  });
  it('keeps "one size" by itself, and the others in their order', () => {
    expect(withSize('clothing', ['L'], 'S')).toEqual(['S', 'L']);
    expect(withSize('clothing', ['S', 'L'], 'one-size')).toEqual(['one-size']);
    expect(withSize('clothing', ['one-size'], 'M')).toEqual(['M']);
    expect(withSize('clothing', ['S', 'M'], 'S')).toEqual(['M']);
  });
  it('keeps the sizes another department has too, and picks the only one there is', () => {
    expect(inDepartment(full(), 'bags')).toMatchObject({ category: 'bags', subcategory: '', sizes: ['S', 'M'] });
    expect(inDepartment(full(), 'watches').sizes).toEqual(['one-size']);
    expect(inDepartment(full(), 'shoes').sizes).toEqual([]);
    const p = full();
    expect(inDepartment(p, 'clothing')).toBe(p);
  });
  it('moves a photo', () => {
    expect(movedTo(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(movedTo(['a', 'b', 'c'], 0, 9)).toEqual(['b', 'c', 'a']);
  });
  it('gives a colour of its own an id nobody else has', () => {
    const first = newShade(words('Forêt d’été'), '#0A3B2C', []);
    expect(first).toMatchObject({ id: 'foret-d-ete', hex: '#0a3b2c' });
    expect(newShade(words('Forêt d’été'), '#0a3b2c', [first]).id).toBe('foret-d-ete-2');
    expect(newShade(words('!'), '#000000', []).id).toBe('color');
  });
});

it('names every colour, label and field in every language', () => {
  for (const { id } of LOCALES)
    for (const key of [...limits.colors.map((c) => `color.${c.id}`), ...FIELDS.flatMap((f) => [`products.field.${f}`, `products.log.field.${f}`]), ...limits.tags.flatMap((x) => [`tag.${x}`, `products.edit.tag.${x}`, `products.edit.tag.${x}Text`])]) expect(MESSAGES[id]?.[key], `${id} ${key}`).toBeTruthy();
});

describe('in the list', () => {
  const departments = [{ id: 'clothing', label: 'Clothing', kinds: [{ id: 'dresses', label: 'Dresses' }] }];
  it('shows an edited product as it is now', () => {
    const { name, brand, category, subcategory } = full();
    expect(factsOf('x', { name, brand, category, subcategory, image: { photo: 'a' } }, 'en', departments, [{ id: 'house', label: 'House' }], () => '/a')).toEqual({ id: 'x', name: 'Kaftan', brandName: 'House', category: 'clothing', subcategory: 'Dresses', keywords: ['Clothing'], image: '/a' });
  });
  it('shows a new one before it has anything', () => {
    const { name, brand, category, subcategory } = emptyPiece();
    expect(factsOf('new-1', { name, brand, category, subcategory }, 'en', departments, [], () => undefined)).toEqual({ id: 'new-1', name: '', brandName: '', category: '', subcategory: '', keywords: [] });
  });
  it('knows what waits, and what the shop is still being built with', () => {
    expect(inList({ draft: { at: '', by: '' } }, 'draft')).toBe(true);
    expect(inList({}, 'draft')).toBe(false);
    expect(onItsWay({ built: 1, edition: 2 })).toBe(true);
    expect(onItsWay({ built: 2, edition: 2 })).toBe(false);
    expect(onItsWay({ edition: 1 })).toBe(true);
    expect(onItsWay({ built: 0 })).toBe(false);
  });
});

describe('laid over the files at build time', () => {
  const file = { id: 'a', name: 'Old', price: 10, tag: 'new', pricePlaceholder: true, images: [{ src: '../a.webp', alt: 'A' }, { src: '../b.webp', alt: 'B' }] };
  const edited = { id: 'a', edition: 2, price: 12, name: { en: 'New', fr: 'Neuf' }, colors: [{ id: 'red', label: { en: 'Red', fr: 'Rouge' } }], images: [{ photo: 'p1', color: 'red' }, { src: '../b.webp', alt: { en: 'B', fr: 'B' } }] };
  const photos = { p1: 'p1.webp' };
  it('changes nothing when nobody edited', () => expect(withEdited([file], { products: [], photos: {} }, 'x')).toEqual([file]));
  it('puts the edit over it, names its photos, and leaves the price to be asked for apart', () => {
    expect(withEdited([file], { products: [edited], photos }, '../p')).toEqual([
      { id: 'a', price: 10, pricePlaceholder: true, edition: 2, name: edited.name, colors: edited.colors, images: [{ src: '../p/p1.webp', alt: { en: 'New, Red', fr: 'Neuf, Rouge' }, color: 'red' }, { src: '../b.webp', alt: { en: 'B', fr: 'B' } }] },
    ]);
  });
  it('lets go of measurements that were taken out', () => {
    expect('measures' in withEdited([{ ...file, measures: { S: { chest: 520 } } }], { products: [edited], photos }, '../p')[0]!).toBe(false);
  });
  it('adds a new product, unless it has no photo to show', () => {
    const added = { ...edited, id: 'n', images: [{ photo: 'p1' }] };
    expect(withEdited([file], { products: [added], photos }, '../p').map((p) => p.id)).toEqual(['a', 'n']);
    expect(withEdited([file], { products: [added], photos: {} }, '../p').map((p) => p.id)).toEqual(['a']);
  });
  it('never takes a file the shop does not have, and keeps the old photos when none is left', () => {
    const odd = { ...edited, images: [{ src: '../../../secret.png' }, { photo: 'lost' }] };
    expect(withEdited([file], { products: [odd], photos }, '../p')[0]!.images).toEqual(file.images);
  });
  it('reads a product back as it was', () => {
    const p = full();
    expect(pieceOf({ ...p, images: [{ src: '../a.webp', alt: 'A' }] })).toEqual({ ...p, images: [{ src: '../a.webp', alt: words('A') }] });
  });
});
