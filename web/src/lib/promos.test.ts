import { describe, expect, it } from 'vitest';
import rules from '@/data/promos.json';
import { MESSAGES } from '@/lib/i18n';
import { icons } from '@/lib/icons';
import { monthsAfter, weeksOf } from '@/lib/months';
import { cleanCode, dayAfter, overBecause, partOff, promoState, shares, takenOff, worth, type Promo } from '@/lib/promos';
import { promoOn } from '@/stores/promo';
import cases from './promos.cases.json';

describe('promo codes, as the API works them out', () => {
  it.each(cases.codes)('"$typed" is $code', ({ typed, code }) => expect(cleanCode(typed) ?? null).toBe(code));
  it.each(cases.worth)('$why', ({ cents, items, delivery, ...promo }) => expect(worth(promo, items, delivery)).toBe(cents));
  it.each(cases.shares)('$off over $totals', ({ totals, off, shares: each }) => expect(shares(totals, off)).toEqual(each));
  it.each(cases.parts)('$why', ({ off, of, gone, back, cents }) => expect(partOff(off, of, gone, back)).toBe(cents));
  it.each(cases.states)('$why', ({ promo, today, state, because }) => {
    expect(promoState(promo, today)).toBe(state);
    expect(overBecause(promo, today)).toBe(because);
  });
  it('gives every piece back what it was given', () => {
    for (const off of [100, 700, 1900]) for (const of of [1, 2, 3, 7]) expect(Array.from({ length: of }, (_, gone) => partOff(off, of, gone, 1)).reduce((a, b) => a + b)).toBe(off);
  });
});

describe('a code in the bag', () => {
  const promo = (more: Partial<Promo>): Promo => ({ code: 'MERCI10', gives: 'percent', value: 10, who: 'all', ...more });
  it('takes off what the order will', () => {
    expect(promoOn(undefined, 110)).toEqual({ off: 0, short: 0, offDelivery: false });
    expect(promoOn(promo({}), 110, 6).off).toBe(11);
    expect(promoOn(promo({ gives: 'amount', value: 20 }), 110, 6).off).toBe(20);
    expect(takenOff({ gives: 'amount', value: 20 }, 11000, 600)).toBe(2000);
  });
  it('waits for the delivery to be known', () => {
    expect(promoOn(promo({ gives: 'delivery', value: undefined }), 110)).toEqual({ off: 0, short: 0, offDelivery: true });
    expect(promoOn(promo({ gives: 'delivery', value: undefined }), 110, 6).off).toBe(6);
  });
  it('says how much is missing, and takes nothing off until then', () => {
    expect(promoOn(promo({ atLeast: 150 }), 110, 6)).toEqual({ off: 0, short: 40, offDelivery: false });
    expect(promoOn(promo({ atLeast: 110 }), 110, 6)).toMatchObject({ off: 11, short: 0 });
  });
});

describe('the data of promo codes', () => {
  it('has words and pictures for each', () => {
    for (const { id, icon } of [...rules.gives, ...rules.who]) {
      expect(icons).toHaveProperty(icon);
      for (const words of Object.values(MESSAGES)) expect([`promos.gives.${id}`, `promos.who.${id}`].some((key) => key in words && `${key}.text` in words)).toBe(true);
    }
  });
  it('suggests names that are codes, also with the highest percentage', () => {
    for (const word of Object.values(rules.suggest)) expect(cleanCode(`${word}${rules.percent.max}`)).toBe(`${word}${rules.percent.max}`);
  });
});

describe('the calendar', () => {
  it('counts days over months and years', () => {
    expect(dayAfter('2026-12-26', 6)).toBe('2027-01-01');
    expect(monthsAfter('2027-01-31', 1)).toBe('2027-02-28');
    expect(monthsAfter('2028-01-31', 1)).toBe('2028-02-29');
    expect(monthsAfter('2027-01-15', -1)).toBe('2026-12-15');
  });
  it('shows whole weeks, from the day they start on', () => {
    const monday = weeksOf('2026-12', 1);
    expect([monday[0]![0], monday.at(-1)!.at(-1), monday.length]).toEqual(['2026-11-30', '2027-01-03', 5]);
    const sunday = weeksOf('2026-12', 7);
    expect([sunday[0]![0], sunday.at(-1)!.at(-1)]).toEqual(['2026-11-29', '2027-01-02']);
    // A month of four weeks exactly.
    expect(weeksOf('2027-02', 1).length).toBe(4);
  });
});
