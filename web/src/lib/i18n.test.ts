import { expect, it } from 'vitest';
import { MESSAGES } from '@/lib/i18n';

const sources = import.meta.glob<string>(['../**/*.{ts,tsx,astro}', '!../**/*.test.ts'], { eager: true, query: '?raw', import: 'default' });

it('has the words for every text the site names', () => {
  const asked = Object.entries(sources).flatMap(([file, source]) => [...source.matchAll(/(?:\bt|AccountError)\(\s*'([\w.-]+)'/g)].map((m) => ({ key: m[1]!, file })));
  expect(asked.length).toBeGreaterThan(100);
  // Plurals are kept as key.one and key.other.
  for (const words of Object.values(MESSAGES)) expect(asked.filter(({ key }) => !(key in words) && !(`${key}.other` in words))).toEqual([]);
});

const files = import.meta.glob<string>('../i18n/*.json', { eager: true, query: '?raw', import: 'default' });
it.each(Object.entries(files))('names each text once in %s', (_, file) => {
  // Of two with one name, JSON keeps the last and says nothing.
  const keys = [...file.matchAll(/^\s*"([\w.-]+)":/gm)].map((m) => m[1]!);
  expect(keys.length).toBeGreaterThan(100);
  expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
});
