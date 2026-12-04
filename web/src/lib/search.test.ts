import { describe, expect, it } from 'vitest';
import { complete, editDistance, fold, highlight, rank, scoreItem, type Searchable } from '@/lib/search';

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
