import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import { cardFile, cardFormats, cardLooks, cover, fitName, layoutCard, wrap, type CardWords, type Measure } from '@/lib/share-card';

/** Every letter as wide as half its size, near enough to a real face. */
const measure: Measure = (text, { size, spacing }) => text.length * size * (0.5 + spacing);
const words: CardWords = { shop: 'Z-Shopping', kicker: 'Amiri · New', name: 'MA-1 Low Top', price: '€690', note: 'Price on 25 Dec 2026', address: 'z-shopping.example.com' };
const long: CardWords = {
  shop: 'Maison des Grandes Occasions de Bonapriso',
  kicker: 'Maison des Grandes Occasions · Épuisé',
  name: 'Robe longue brodée à la main en satin de soie avec traîne amovible et ceinture assortie',
  price: '12 450 000 XAF',
  note: 'Prix au 25 décembre 2026',
  address: 'boutique.maison-des-grandes-occasions.example.com',
};

describe('the lines of a name', () => {
  it('are as few as they can be, and never cut a word', () => {
    expect(wrap('one two three', 8, (s) => s.length)).toEqual(['one two', 'three']);
    expect(wrap('extraordinary', 4, (s) => s.length)).toEqual(['extraordinary']);
    expect(wrap('', 4, (s) => s.length)).toEqual([]);
  });
  it('get smaller before anything of it is dropped', () => {
    expect(fitName('MA-1 Low Top', 800, 2, { from: 92, to: 56 }, measure)).toEqual({ size: 92, lines: ['MA-1 Low Top'] });
    const smaller = fitName('Hand embroidered long satin dress', 520, 2, { from: 92, to: 56 }, measure);
    expect(smaller.size).toBeLessThan(92);
    expect(smaller.lines.join(' ')).toBe('Hand embroidered long satin dress');
  });
  it('end in an ellipsis when even the smallest is too long', () => {
    const { size, lines } = fitName(long.name, 600, 2, { from: 92, to: 56 }, measure);
    expect(size).toBe(56);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/…$/);
    for (const l of lines) expect(l.length * 28).toBeLessThanOrEqual(600);
  });
});

describe('every picture', () => {
  for (const format of cardFormats)
    for (const look of cardLooks)
      for (const [kind, w] of Object.entries({ usual: words, long }))
        it(`has room for everything: ${format.id}, ${look.id}, ${kind} texts`, () => {
          const { photo, emblem, code, lines } = layoutCard(format, look, w, measure);
          const boxes = lines.map((l) => ({ text: l.text, x: l.x, y: l.y - l.size * 0.75, width: measure(l.text, l), height: l.size * 0.75 }));
          for (const b of [...boxes, emblem, code]) {
            expect(b.x).toBeGreaterThanOrEqual(0);
            expect(b.x + b.width).toBeLessThanOrEqual(format.width);
            // Nothing is written where the apps put their buttons.
            expect(b.y).toBeGreaterThanOrEqual(format.top - 1);
            expect(b.y + b.height).toBeLessThanOrEqual(format.height - format.bottom + 1);
          }
          const apart = (a: typeof emblem, b: typeof emblem) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
          boxes.forEach((a, i) => {
            for (const b of [emblem, code, ...boxes.slice(i + 1), ...(look.full ? [] : [photo])]) expect(apart(a, b), `${a.text} is on ${JSON.stringify(b)}`).toBe(true);
          });
          expect(photo.width).toBeGreaterThan(300);
          expect(photo.height).toBeGreaterThan(300);
        });
  it('has a name for its format and its look', () => {
    for (const f of cardFormats) for (const key of [`share.format.${f.id}`, `share.format.${f.id}.hint`]) expect(en).toHaveProperty([key]);
    for (const l of cardLooks) expect(en).toHaveProperty([`share.look.${l.id}`]);
  });
});

it('fills a box from the middle of a photo', () => {
  expect(cover({ width: 400, height: 200 }, { width: 100, height: 100 })).toEqual({ x: 100, y: 0, width: 200, height: 200 });
  expect(cover({ width: 200, height: 400 }, { width: 100, height: 100 })).toEqual({ x: 0, y: 100, width: 200, height: 200 });
});

it('names the file after the piece', () => expect(cardFile('ma-1', cardFormats[0]!)).toBe(`ma-1-${cardFormats[0]!.id}.jpg`));
