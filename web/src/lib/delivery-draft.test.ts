import { describe, expect, it } from 'vitest';
import type { DeliveryArea } from '@/lib/delivery-areas';
import { areaFor } from '@/lib/delivery-areas';
import { areaKind, areaName, asksFor, cashWorks, dayMarks, exampleIn, firstBasket, newId, ownerOf, payersIn, placeArea, placeTaken, reach, whatChanged, withoutArea, withoutMethod } from '@/lib/delivery-draft';
import { createI18n } from '@/lib/i18n';
import type { Values } from '@/lib/settings';

const en = createI18n('en');
const terms = (price: number, days: [number, number] = [1, 2], freeOver?: number) => ({ price, days, ...(freeOver ? { freeOver } : {}) });
const corsica: DeliveryArea = { id: 'corsica', countries: ['FR'], postcodes: ['20'], methods: { slow: terms(9, [4, 6]) } };
const france: DeliveryArea = { id: 'france', countries: ['FR', 'MC'], methods: { slow: terms(6, [3, 5], 150), fast: terms(15) } };
const north: DeliveryArea = { id: 'north', countries: ['BE', 'NL'], methods: { slow: terms(9, [3, 6]) } };
const world: DeliveryArea = { id: 'world', countries: '*', except: ['KP'], methods: { slow: terms(35, [7, 14]) } };
const areas = [corsica, france, north, world];
const methods = [{ id: 'slow', icon: 'a', label: { en: 'Slow', fr: 'Lent' } }, { id: 'fast', icon: 'b', label: { en: 'Fast', fr: 'Vite' } }];
const values = { 'shipping.areas': areas, 'shipping.methods': methods, 'payments.methods': [{ id: 'card', provider: 'stripe' }, { id: 'cash', areas: ['corsica'] }] } as unknown as Values;

describe('areas', () => {
  it('are named after their places', () => {
    expect(areas.map((a) => areaName(a, en))).toEqual(['France, postcodes from 20', 'France and Monaco', 'Belgium and Netherlands', 'Everywhere else']);
    expect(areaName({ ...north, countries: ['BE', 'NL', 'LU', 'DE'] }, en)).toBe('Belgium, Netherlands and 2 more');
    expect(areaName({ ...corsica, postcodes: undefined, countries: ['US'], cities: ['Hilo'], regions: ['AK'] }, en, { US: [['AK', 'Alaska']] })).toBe('Hilo and Alaska');
  });
  it('go before the wider ones', () => {
    const paris: DeliveryArea = { id: 'paris', countries: ['FR'], cities: ['Paris'], methods: {} };
    expect(placeArea(areas, paris).map((a) => a.id)).toEqual(['corsica', 'paris', 'france', 'north', 'world']);
    expect(placeArea(areas, { ...paris, cities: undefined, countries: ['JP'] }).map((a) => a.id)).toEqual(['corsica', 'france', 'north', 'paris', 'world']);
    // One that keeps its kind keeps its place; one that becomes wider moves.
    expect(placeArea(areas, { ...france, methods: {} }).map((a) => a.id)).toEqual(['corsica', 'france', 'north', 'world']);
    expect(placeArea([corsica, paris, france], { ...corsica, postcodes: undefined, countries: ['IT'] }).map((a) => a.id)).toEqual(['paris', 'france', 'corsica']);
  });
  it('take a country from the one that had it', () => {
    const next = placeArea(areas, { ...north, countries: ['BE', 'NL', 'MC'] });
    expect(next.find((a) => a.id === 'france')!.countries).toEqual(['FR']);
    expect(next.find((a) => a.id === 'corsica')!.countries).toEqual(['FR']);
    expect(ownerOf('MC', areas)).toMatchObject({ area: { id: 'france' }, only: false });
    expect(ownerOf('MC', areas, 'france')).toBeUndefined();
    expect(ownerOf('FR', next)).toMatchObject({ only: true });
  });
  it('do not share a place', () => {
    const cm: DeliveryArea = { id: 'cm', countries: ['CM'], cities: ['Yaoundé'], methods: {} };
    expect(placeTaken('cities', 'yaounde', 'CM', [cm])).toBe(cm);
    expect(placeTaken('cities', 'yaounde', 'TD', [cm])).toBeUndefined();
    expect(placeTaken('cities', 'yaounde', 'CM', [cm], 'cm')).toBeUndefined();
  });
  it('get an id of their own', () => {
    expect(newId('Yaoundé, Garoua', [])).toBe('yaounde-garoua');
    expect(newId('Douala', ['douala', 'douala-2'])).toBe('douala-3');
    expect(newId('…', [])).toBe('new');
  });
  it('each have an address to try that is in them', () => {
    for (const a of areas) expect(areaFor(exampleIn(a, areas), areas)!.id).toBe(a.id);
    expect(asksFor('FR', areas)).toEqual({ city: false, region: false, postalCode: true });
    expect(areaKind(corsica)).toBe('part');
  });
  it('are as far as the quickest way there', () => {
    expect(areas.map(reach)).toEqual([6, 2, 6, 14]);
    expect(reach({ ...world, methods: {} })).toBeUndefined();
    expect(dayMarks(14)).toEqual([3, 7, 14]);
    expect(dayMarks(1)).toEqual([1]);
    expect(dayMarks(500).at(-1)).toBe(120);
  });
});

describe('taking away', () => {
  it('an area, and the cash that was only taken there', () => {
    expect(withoutArea(values, 'corsica')).toEqual({ 'shipping.areas': [france, north, world], 'payments.methods': [{ id: 'card', provider: 'stripe' }] });
    expect(withoutArea(values, 'north')).toEqual({ 'shipping.areas': [corsica, france, world] });
  });
  it('not the last way to pay, nor the last delivery at home', () => {
    expect(withoutArea({ ...values, 'payments.methods': [{ id: 'cash', areas: ['corsica'] }] } as Values, 'corsica')).toBeUndefined();
    expect(withoutArea({ ...values, 'shipping.areas': [france], 'payments.methods': [{ id: 'cash' }] } as Values, 'france')).toBeUndefined();
    expect(withoutMethod({ ...values, 'shipping.areas': [north, { ...france, methods: { fast: terms(1) } }] } as Values, 'fast')).toBeUndefined();
  });
  it('a way to deliver, from every area', () => {
    const { 'shipping.methods': left, 'shipping.areas': now } = withoutMethod(values, 'fast')!;
    expect(left).toEqual([methods[0]]);
    expect(now!.map((a) => Object.keys(a.methods))).toEqual([['slow'], ['slow'], ['slow'], ['slow']]);
  });
});

describe('paying', () => {
  it('in cash only where the money keeps its value', () => {
    expect(cashWorks(france)).toBe(true);
    expect(cashWorks({ ...north, countries: ['GB'] })).toBe(false);
    expect(cashWorks({ ...north, countries: ['CM'] })).toBe(true);
  });
  it('counts the countries where it works', () => {
    expect(payersIn({ id: 'cash', areas: ['north'] }, areas)).toEqual(['BE', 'NL']);
    expect(payersIn({ id: 'mobile_money' }, [north])).toEqual([]);
    expect(payersIn({ id: 'card' }, areas)).not.toContain('KP');
  });
  it('starts from half of what makes it free', () => {
    expect(firstBasket(areas)).toBe(75);
    expect(firstBasket([{ ...france, methods: { slow: terms(6) } }])).toBe(60);
    expect(firstBasket([{ ...france, methods: { slow: terms(0) } }])).toBeGreaterThan(0);
  });
});

describe('what changed', () => {
  const say = (field: string, before: unknown, after: unknown) => whatChanged(field, before, after, methods, areas, en);
  it('in the areas', () => {
    const next = [{ ...corsica, postcodes: ['20', '21'] }, { ...france, methods: { slow: terms(7, [3, 4]) } }, world, { ...north, id: 'new' }];
    expect(say('shipping.areas', areas, next)).toEqual([
      'France, postcodes from 20 and 21: other places',
      'France and Monaco: Slow, €6 becomes €7',
      'France and Monaco: Slow never free',
      'France and Monaco: Slow in 3 to 4 working days',
      'France and Monaco: Fast removed',
      'Added: Belgium and Netherlands',
      'Removed: Belgium and Netherlands',
    ]);
  });
  it('in the ways to deliver and to pay', () => {
    expect(say('shipping.methods', methods, [{ ...methods[0]!, label: { en: 'Calm', fr: 'Lent' } }])).toEqual(['Slow becomes Calm', 'Removed: Fast']);
    const [card, cash] = [{ id: 'card', provider: 'stripe' }, { id: 'cash', areas: ['corsica'] }];
    expect(say('payments.methods', [card, cash], [{ id: 'cash', upTo: 200 }, card])).toEqual(['Cash on delivery everywhere', 'Cash on delivery up to €200', 'Cash on delivery comes first']);
    expect(say('payments.methods', [card, cash], [card])).toEqual(['Cash on delivery turned off']);
    expect(say('payments.methods', [card, cash], [card, { ...cash, first: 'delivery' }])).toEqual(['Cash on delivery: delivery is paid first']);
    expect(say('payments.methods', [card, { ...cash, first: 'delivery' }], [card, { ...cash, first: 20 }])).toEqual(['Cash on delivery: 20% is paid first']);
    expect(say('payments.methods', [card, { ...cash, first: 20 }], [card, cash])).toEqual(['Cash on delivery: nothing to pay first']);
    expect(say('returns.days', 1, 2)).toBeUndefined();
  });
});
