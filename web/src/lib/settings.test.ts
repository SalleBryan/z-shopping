import { describe, expect, it } from 'vitest';
import { withPublished, withTerms } from '../../published.mjs';
import { MESSAGES } from '@/lib/i18n';
import subdivisions from '@/data/address/subdivisions.json';
import { deliveryAreas, deliveryMethods } from '@/lib/delivery-areas';
import { shopPayments } from '@/lib/payments';
import { changedFields, check, FIELDS, fits, inShort, pages, sections, standing, undoing, updateMinutes, withDraft, type Field, type Settings, type Values } from '@/lib/settings';
import cases from './settings.cases.json';

const NOW = Date.parse('2026-12-24T10:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const values = { 'shop.description': 'Shoes', 'shop.business': null, 'returns.days': 14, 'returns.refundDays': 14, 'returns.sendBack': 'customer', 'returns.outcomes': ['refund'] } as Values;
const selling = { 'shipping.areas': deliveryAreas, 'shipping.methods': deliveryMethods, 'payments.methods': shopPayments };
const settings = (more: Partial<Settings> = {}): Settings => ({ version: 2, at: ago(1), by: 'Sam', values, history: [], updates: true, ...more });

describe('values', () => {
  it.each(cases.values)('$field: $why', ({ field, value, kept }) => expect(check(field as Field, value)).toEqual(kept));
  it.each(cases.together)('together: $why', ({ values: more, fits: right }) => {
    const codes = Object.fromEntries(Object.entries(subdivisions.countries).map(([c, list]) => [c, list.map(([code]) => code!)]));
    expect(fits({ ...values, ...selling, ...more } as Values, codes)).toBe(right);
  });
  it('every page has sections, and a name in every language', () => {
    for (const { id } of pages) {
      expect(sections.some((s) => s.page === id)).toBe(true);
      for (const messages of Object.values(MESSAGES)) expect(messages).toHaveProperty([`settings.page.${id}`]);
    }
  });
  it('every setting is in one section, and has a name in every language', () => {
    expect(sections.flatMap((s) => s.fields).sort()).toEqual([...FIELDS].sort());
    for (const messages of Object.values(MESSAGES)) {
      for (const s of sections) expect(messages).toHaveProperty([`settings.section.${s.id}`]);
      for (const f of FIELDS) expect(messages).toHaveProperty([`settings.${f}`]);
    }
  });
});

describe('a draft', () => {
  it('lies over what is in force', () => {
    const s = settings({ draft: { values: { 'returns.days': 30 }, rev: 'a', at: ago(0), by: 'Sam' } });
    expect(withDraft(s)).toMatchObject({ 'returns.days': 30, 'returns.refundDays': 14 });
    expect(changedFields(s)).toEqual(['returns.days']);
    expect(changedFields(settings())).toEqual([]);
  });
  it('takes back a change alone, or with those that need it', () => {
    const home = [{ id: 'home', countries: ['FR'], methods: {} }];
    const cash = [{ id: 'cash', areas: ['home'] }];
    const s = settings({ values: { ...values, ...selling }, draft: { values: { 'shipping.areas': home, 'payments.methods': cash, 'returns.days': 30 }, rev: 'a', at: ago(0), by: 'Sam' } });
    expect(undoing(s, 'returns.days')).toEqual({ 'returns.days': 14 });
    // The areas as they were have no "home" for cash to be taken in.
    expect(undoing(s, 'shipping.areas')).toEqual(selling);
    const alone = settings({ values: { ...values, ...selling }, draft: { values: { 'payments.methods': [{ id: 'cash' }] }, rev: 'a', at: ago(0), by: 'Sam' } });
    expect(undoing(alone, 'payments.methods')).toEqual({ 'payments.methods': shopPayments });
  });
  it('says what changes in a few words', () => {
    const i18n = { t: (key: string, vars?: Record<string, string | number>) => `${key}${vars?.count ?? ''}`, l: String, intl: 'en-GB' };
    expect(inShort('returns.days', 30, i18n)).toBe('return.period.days30');
    expect(inShort('returns.outcomes', ['refund', 'exchange'], i18n)).toBe('settings.returns.outcomes.refund and settings.returns.outcomes.exchange');
    expect(inShort('shop.business', null, i18n)).toBe('settings.nothing');
    expect(inShort('shop.business', { name: 'Z SARL', address: [] }, i18n)).toBe('Z SARL');
  });
});

describe('where a publication stands', () => {
  it.each([
    ['nothing published yet', settings({ version: 0 }), 0, 'none'],
    ['the shop has it', settings(), 2, 'shown'],
    ['nobody can tell', settings(), undefined, 'shown'],
    ['a moment ago', settings(), 1, 'coming'],
    ['too long ago', settings({ at: ago(updateMinutes + 1) }), 1, 'late'],
    ['the update did not start', settings({ started: false }), 1, 'late'],
    ['somebody has to update the site', settings({ updates: false }), 1, 'waits'],
  ])('%s', (_, s, shown, stands) => expect(standing(s, shown, NOW)).toBe(stands));
});

describe('the published values over a shop\'s files', () => {
  it('replaces, adds and takes away', () => {
    const file = { days: 14, sendBack: 'customer', business: { name: 'Z' } };
    expect(withPublished('returns', file, { 'returns.days': 30, 'shop.days': 5 })).toEqual({ ...file, days: 30 });
    expect(withPublished('shop', file, { 'shop.business': null })).toEqual({ days: 14, sendBack: 'customer' });
    expect(file.days).toBe(14);
  });
  it('lays the terms the platform gave over the shop, and nothing else', () => {
    const file = { name: 'Z', plan: 'pro' };
    const laid = (answer: Parameters<typeof withTerms>[0]) => withPublished('shop', file, withTerms(answer).values);
    expect(laid({ version: 1, values: {}, plan: 'essential', suspended: true })).toEqual({ name: 'Z', plan: 'essential', suspended: true });
    expect(laid({ version: 1, values: { 'shop.name': 'Y' }, plan: 'pro', suspended: false })).toEqual({ name: 'Y', plan: 'pro' });
    expect(laid({ version: 0, values: {} })).toEqual(file);
  });
});
