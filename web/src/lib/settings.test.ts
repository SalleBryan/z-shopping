import { describe, expect, it } from 'vitest';
import { withPublished } from '../../published.mjs';
import { MESSAGES } from '@/lib/i18n';
import { changedFields, check, FIELDS, inShort, sections, standing, updateMinutes, withDraft, type Field, type Settings, type Values } from '@/lib/settings';
import cases from './settings.cases.json';

const NOW = Date.parse('2026-12-24T10:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const values = { 'shop.description': 'Shoes', 'shop.business': null, 'returns.days': 14, 'returns.refundDays': 14, 'returns.sendBack': 'customer', 'returns.outcomes': ['refund'] } as Values;
const settings = (more: Partial<Settings> = {}): Settings => ({ version: 2, at: ago(1), by: 'Sam', values, history: [], updates: true, ...more });

describe('values', () => {
  it.each(cases.values)('$field: $why', ({ field, value, kept }) => expect(check(field as Field, value)).toEqual(kept));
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
});
