import { describe, expect, it } from 'vitest';
import { homeWith } from '../../products.mjs';
import { homeChanges, lackingWords, onSale, type Home } from './home';
import { createI18n } from './i18n';

const home: Home = {
  sections: ['departments', 'featured'],
  cover: { category: 'shoes', eyebrow: { en: 'New', fr: 'Nouveau' }, image: { src: 'a.jpg' }, focus: 'center' },
  tiles: [
    { category: 'bags', image: { src: 'b.jpg' } },
    { category: 'clothing', image: { src: 'c.jpg' } },
  ],
  spotlight: 's1',
  featured: { title: 'Featured', pieces: ['s2', 'b1', 'c1'] },
  editorial: { title: 'More', category: 'clothing', pieces: ['c1', 'c2', 'b2'] },
  showcase: 'bags',
};
const piece = (id: string, category: string, hidden = false) => ({ id, category, hidden });
const all = [piece('s1', 'shoes'), piece('s2', 'shoes'), piece('s3', 'shoes'), piece('b1', 'bags'), piece('b2', 'bags'), piece('c1', 'clothing'), piece('c2', 'clothing')];
const without = (...ids: string[]) => all.map((p) => (ids.includes(p.id) ? { ...p, hidden: true } : p));
const ids = (list: { id: string }[]) => list.map((p) => p.id);

describe('what the home page shows', () => {
  it('is what was picked, in that order', () => {
    const shown = onSale(home, all);
    expect(shown).toMatchObject({ cover: 'shoes', tiles: ['bags', 'clothing'], spotlight: { id: 's1' }, showcase: 'bags', editorialCategory: 'clothing' });
    expect(ids(shown.featured)).toEqual(['s2', 'b1', 'c1']);
    expect(ids(shown.editorial)).toEqual(['c1', 'c2', 'b2']);
  });
  it('puts the next featured product in the place of one that is off sale, and never one twice', () => {
    const shown = onSale(home, without('s1', 'c2'));
    expect(shown.spotlight?.id).toBe('s2');
    expect(ids(shown.editorial)).toEqual(['c1', 'b1', 'b2']);
    expect(ids(shown.featured)).toEqual(['s2', 'b1', 'c1']);
  });
  it('leaves out a featured product that is off sale', () => expect(ids(onSale(home, without('b1')).featured)).toEqual(['s2', 'c1']));
  it('opens a department that has something, one not on the page yet if there is', () => {
    const shown = onSale({ ...home, tiles: [{ category: 'bags' }, { category: 'shoes' }] }, without('b1', 'b2'));
    expect(shown.tiles).toEqual(['clothing', 'shoes']);
    expect(shown.showcase).toBeUndefined();
  });
  it('shows what there is while nothing is picked, the spotlight not twice', () => {
    const shown = onSale({ ...home, spotlight: undefined, featured: { ...home.featured, pieces: [] }, editorial: { ...home.editorial, pieces: [] } }, without('s1'));
    expect(shown.spotlight?.id).toBe('s2');
    expect(ids(shown.featured)).toEqual(['s2', 's3', 'b1', 'b2', 'c1', 'c2']);
    expect(shown.editorial).toEqual([]);
  });
  it('has nothing to show when nothing is on sale', () => {
    const shown = onSale(home, []);
    expect(shown).toMatchObject({ cover: 'shoes', featured: [], editorial: [] });
    expect(shown.spotlight ?? shown.showcase).toBeUndefined();
  });
});

describe('texts in every language', () => {
  it('lacks one that has to be there', () => expect(lackingWords({ en: 'New', fr: ' ' }, 'fr')).toBe(true));
  it('may leave one out in all of them, not in some', () => {
    expect(lackingWords({ en: '', fr: '' }, 'fr', true)).toBe(false);
    expect(lackingWords({ en: 'New', fr: '' }, 'fr', true)).toBe(true);
    expect(lackingWords({ en: 'New', fr: '' }, 'en', true)).toBe(false);
  });
});

describe('what changed', () => {
  const i18n = createI18n('en');
  const lines = (field: keyof Home, after: unknown) => homeChanges(`home.${field}`, home[field], after, i18n);
  it('is said part by part', () => {
    expect(lines('cover', { ...home.cover, image: { photo: 'x' }, category: 'bags', focus: 'top' })).toEqual(['Another photo', 'Part in view: Top', 'Opens the department Bags']);
    expect(lines('tiles', [home.tiles[0], { ...home.tiles[1], image: { src: 'd.jpg' } }])).toEqual(['Second department: Another photo']);
    expect(lines('sections', ['featured', 'brands', 'departments'])).toEqual(['Added: Brands', 'Another order']);
    expect(lines('sections', ['featured'])).toEqual(['Taken off: Departments']);
    expect(lines('featured', { ...home.featured, pieces: ['b1', 's2', 'c1'] })).toEqual(['Another order']);
    expect(lines('editorial', { ...home.editorial, title: 'Yours', pieces: ['c1', 'c2', 'b1'] })).toEqual(['New words', 'Other products, 3 in all']);
  });
  it('leaves the other settings to their own pages', () => expect(homeChanges('returns.days', 14, 30, i18n)).toBeUndefined());
});

describe('the home page the site is built with', () => {
  const file = { ...home, footerBrands: ['nike'] };
  const place = ({ src, photo }: { src?: string; photo?: string }) => src ?? (photo === 'here' ? 'sent/here.webp' : undefined);
  it('has what was published over what the shop started with', () => {
    const built = homeWith(file, { 'home.showcase': 'shoes', 'home.cover': { ...home.cover, image: { photo: 'here' } }, 'returns.days': 30 }, place);
    expect(built).toMatchObject({ id: 'home', showcase: 'shoes', spotlight: 's1', footerBrands: ['nike'], cover: { image: 'sent/here.webp' }, tiles: [{ image: 'b.jpg' }, { image: 'c.jpg' }] });
    expect(built).not.toHaveProperty('days');
  });
  it('keeps the first photo in the place of one that is not there', () => {
    const built = homeWith(file, { 'home.tiles': [{ category: 'bags', image: { photo: 'gone' } }, home.tiles[1]] }, place);
    expect(built.tiles.map((x: { image: unknown }) => x.image)).toEqual(['b.jpg', 'c.jpg']);
  });
});
