import { describe, expect, it } from 'vitest';
import { COUNTRIES, currencyOf, filesOf, idOf, languagesOf, lettersOf, problemsIn, SILKS, silk, wrongIn } from '../../new-shop.mjs';
import rates from '@/data/rates.json';
import starts from '@/data/new-shop.json';
import staff from '@/data/staff.json';
import settings from '@/data/settings.json';
import { areaProblems } from './delivery-areas';
import { COUNTRIES as ALL } from './market';
import { cases, right } from './new-shop.cases.json';
import { shop } from './shop';

const given = { id: 'chez-awa', name: 'Chez Awa', country: 'CM', delivery: '1500' };
const read = (answers: Partial<typeof given> & Record<string, string> = {}) => {
  const files = filesOf({ ...given, ...answers });
  return (file: string) => JSON.parse(files[file]!);
};

describe('the answers for a new shop', () => {
  it('may be four', () => expect(problemsIn(given)).toEqual([]));
  it.each([
    ['id', { id: 'Chez Awa' }],
    ['id', { id: '2-awa' }],
    ['id', { id: 'a'.repeat(31) }],
    ['name', { name: ' ', letters: 'A' }],
    ['country', { country: 'XX' }],
    ['currency', { currency: 'ABC' }],
    ['delivery', { delivery: '' }],
    ['delivery', { delivery: '-5' }],
    ['languages', { languages: 'fr,de' }],
    ['languages', { languages: 'fr,fr' }],
    ['plan', { plan: 'gold' }],
    ['colour', { colour: 'red' }],
    ['letters', { letters: 'ABCDEFGH' }],
    ['days', { days: '5-1' }],
    ['url', { url: 'http://chez-awa.test' }],
  ])('have a wrong %s: %o', (what, wrong) => {
    const found = problemsIn({ ...given, ...wrong });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(new RegExp(`^${what}: `));
  });
  it.each(cases)('are looked at as the API does: $why', ({ with: change, wrong }) => expect(wrongIn({ ...right, ...change })).toEqual(wrong));
  it('may name nearly every country, each with money that has a rate', () => {
    expect(ALL.filter((c) => !COUNTRIES.has(c)).length).toBeLessThan(5);
    const without = [...COUNTRIES].filter((c) => !(currencyOf(c)! in rates.rates));
    for (const country of without) expect(wrongIn({ ...given, country })).toEqual(['currency']);
    expect(without.length).toBeLessThan(10);
  });
  it.each([['Chez Awa', 'chez-awa'], ['  Élégance & Co. ', 'elegance-co'], ['2 Rives', 'rives'], ['L’Œuvre', 'l-oeuvre'], ['東京', ''], ['The very best clothes and shoes', 'the-very-best-clothes-and-shoe']])('makes a short name of "%s"', (name, id) => {
    expect(idOf(name)).toBe(id);
    if (id) expect(wrongIn({ ...given, id })).toEqual([]);
  });
  it('gives the letters of its emblem', () => {
    expect(lettersOf('Chez Awa et Filles')).toBe('CA');
    expect(lettersOf("l'Élégante")).toBe('LÉ');
  });
  it('speaks the language of its country first', () => {
    expect(languagesOf('CM')[0]).toBe('fr');
    expect(languagesOf('NG')[0]).toBe('en');
  });
});

describe('the files of a new shop', () => {
  it('say what the shop is', () => {
    const made = read()('shop.json');
    expect(made).toMatchObject({ id: 'chez-awa', name: 'Chez Awa', country: 'CM', currency: 'XAF', plan: starts.defaults.plan });
    expect(made.locales[0]).toEqual({ id: 'fr', intl: 'fr-CM' });
    // Its registered details are its owner's to give, on the settings page.
    expect(made.business).toBeUndefined();
  });
  it('have only the languages asked for', () => {
    const file = read({ languages: 'en' });
    expect(file('shop.json').description).toEqual({ en: 'Chez Awa, the online shop.' });
    expect(file('home.json').cover.eyebrow).toEqual({ en: 'New in' });
  });
  it('deliver in its own country for the price given', () => {
    const { areas } = read({ days: '2-3' })('shipping.json');
    expect(areas).toEqual([{ id: 'cm', countries: ['CM'], methods: { standard: { price: 1500, days: [2, 3] } } }]);
    // The check knows the country of the shop the tests run with.
    const there = read({ country: shop.country, currency: shop.currency })('shipping.json');
    expect(areaProblems(there.areas, there.methods, {})).toEqual([]);
  });
  it('take mobile money where people have it, else a card, and cash', () => {
    const ways = (answers: Record<string, string>) => read(answers)('payments.json').methods.map((m: { id: string }) => m.id);
    expect(ways({})).toEqual(['mobile_money', 'cash']);
    expect(ways({ country: 'FR' })).toEqual(['card', 'cash']);
  });
  it('have nothing to sell and nothing picked', () => {
    const file = read();
    expect(file('products.json')).toEqual([]);
    expect(file('home.json').featured.pieces).toEqual([]);
    expect(file('home.json').sections).toEqual(settings.fields['home.sections'].of);
  });
  it('have an owner to try it with, and roles that are there', () => {
    const team = read()('persona.json').team.map((p: { role: string }) => p.role);
    expect(team[0]).toBe('owner');
    for (const role of team) expect(JSON.stringify(staff)).toContain(`"${role}"`);
  });
  it('draw its emblem with its letters', () => expect(filesOf({ ...given, letters: 'aw' })['emblem.svg']).toMatch(/^<svg /));
});

describe('the silk of its first photos', () => {
  it('fills the picture, with light and shade', () => {
    const pixels = silk('#7A1F35', { width: 60, height: 45, fold: SILKS[0]!.fold });
    expect(pixels).toHaveLength(60 * 45 * 3);
    const reds = [...pixels].filter((_, i) => i % 3 === 0);
    expect(Math.max(...reds) - Math.min(...reds)).toBeGreaterThan(100);
  });
});
