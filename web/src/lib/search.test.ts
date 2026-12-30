import { describe, expect, it } from 'vitest';
import SEARCH from '@/data/search.json';
import taxonomy from '@/data/taxonomy.json';
import { complete, editDistance, fold, highlight, otherWords, rank, scoreItem, soldOutLast, type Searchable } from '@/lib/search';

const items: Searchable[] = [
  { id: 'aj1', name: 'Air Jordan 1 High Black Patent', brandName: 'Jordan', category: 'Shoes', subcategory: 'Sneakers' },
  { id: 'aj4', name: 'Air Jordan 4 Grey Blue', brandName: 'Jordan', category: 'Shoes', subcategory: 'Sneakers' },
  { id: 'dunk', name: 'Dunk Low Neutral Olive', brandName: 'Nike', category: 'Shoes', subcategory: 'Sneakers' },
  { id: 'tote', name: 'Iridescent Tote with Cloud Charm', brandName: 'Z-Shopping', category: 'Bags', subcategory: 'Totes' },
  { id: 'hermes', name: 'Carriage Bag', brandName: 'Hermès', category: 'Bags', subcategory: 'Shoulder bags' },
  { id: 'hublot', name: 'Big Bang Unico Rose Gold', brandName: 'Hublot', category: 'Watches', subcategory: 'Watches' },
];
const ids = (q: string) => rank(items, q).map((r) => r.item.id);

describe('search', () => {
  it('folds accents, case and punctuation', () => {
    expect(fold("Hermès  Paris's")).toBe('hermes pariss');
  });

  it('finds a piece from the start of a word while it is being typed', () => {
    expect(ids('jor')).toEqual(['aj1', 'aj4']);
    expect(ids('jordan 4')[0]).toBe('aj4');
  });

  it('needs every typed word to match', () => {
    expect(ids('jordan olive')).toEqual([]);
    expect(ids('nike olive')).toEqual(['dunk']);
  });

  it('forgives a typo in longer words', () => {
    expect(ids('jrodan')).toContain('aj1');
    expect(ids('hublto')).toEqual(['hublot']);
    expect(ids('irridescent')).toEqual(['tote']);
  });

  it('keeps near misses to words that start the same way', () => {
    expect(ids('gold')).toEqual(['hublot']);
  });

  it('shows near misses only when nothing matches as typed', () => {
    const shop: Searchable[] = [
      { id: 'boots', name: 'Chelsea', brandName: 'A', category: 'Shoes', subcategory: 'Boots' },
      { id: 'boats', name: 'Boats', brandName: 'B', category: 'Bags', subcategory: 'Totes' },
    ];
    expect(rank(shop, 'boots').map((r) => r.item.id)).toEqual(['boots']);
    expect(rank(shop.slice(1), 'boots').map((r) => r.item.id)).toEqual(['boats']);
  });

  it('takes a four-letter word for another only when its letters were swapped', () => {
    expect(ids('nkie')).toEqual(['dunk']);
    expect(ids('robe')).toEqual([]);
  });

  const polo: Searchable = { id: 'polo', name: 'Striped Knit', brandName: 'A', category: 'clothing', categoryLabel: 'V\u00eatements', subcategory: 'T-shirts et polos', keywords: otherWords('clothing', 't-shirts-polos'), sizes: ['M', '42'] };
  it.each(['tshirt', 't-shirt', 'T shirt', 'tee', 'v\u00eatement', 'clothes', 'polo pour', 'un polo', 'size 42', 'taille M', 'polo 42', 'polo size m'])('finds a polo by "%s"', (q) => {
    expect(rank([polo], q)).toHaveLength(1);
  });
  it.each(['size 43', 'taille S', 'polo 43', 'chaussure'])('does not find a polo by "%s"', (q) => {
    expect(rank([polo], q)).toEqual([]);
  });

  it('puts what is sold out after the rest', () => {
    expect(rank([{ ...items[0]!, soldOut: true }, items[1]!], 'jordan 1').map((r) => r.item.id)).toEqual(['aj1']);
    expect(rank([{ ...items[0]!, soldOut: true }, items[1]!], 'jordan').map((r) => r.item.id)).toEqual(['aj4', 'aj1']);
    expect(soldOutLast([{ id: 1, soldOut: true }, { id: 2 }, { id: 3 }]).map((x) => x.id)).toEqual([2, 3, 1]);
  });

  it('has other words for every category and kind of piece, and for nothing else', () => {
    expect(Object.keys(SEARCH.words).sort()).toEqual(taxonomy.flatMap((c) => [c.id, ...c.subcategories.map((s) => s.id)]).sort());
  });

  it('does not guess on very short words', () => {
    expect(ids('xz')).toEqual([]);
  });

  it('matches brands written with or without accents', () => {
    expect(ids('hermes')).toEqual(['hermes']);
  });

  it('ranks a name starting with the query above a passing mention', () => {
    expect(scoreItem(items[2]!, 'dunk')).toBeGreaterThan(scoreItem(items[2]!, 'olive'));
  });

  it('completes the unfinished word from the best matches, keeping what was typed', () => {
    expect(complete(rank(items, 'jor'), 'jor')).toBe('jordan');
    expect(complete(rank(items, 'Air Jor'), 'Air Jor')).toBe('Air Jordan');
    expect(complete(rank(items, 'jordan '), 'jordan ')).toBe('');
    expect(complete(rank(items, 'j'), 'j')).toBe('');
  });

  it('measures edit distance with transpositions and stops early', () => {
    expect(editDistance('jrodan', 'jordan', 2)).toBe(1);
    expect(editDistance('abc', 'xyzxyz', 1)).toBe(2);
  });

  it('marks the typed part of each word for highlighting', () => {
    expect(highlight('Air Jordan 4', 'jor')).toEqual([
      { text: 'Air ', hit: false },
      { text: 'Jor', hit: true },
      { text: 'dan 4', hit: false },
    ]);
    expect(highlight('Hermès', 'herm').map((p) => p.text)).toEqual(['Herm', 'ès']);
  });
});
