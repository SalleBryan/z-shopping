import { describe, expect, it } from 'vitest';
import rules from '@/data/measures.json';
import taxonomy from '@/data/taxonomy.json';
import { MESSAGES } from './i18n';
import { DRAWN } from './measure-drawings';
import { closestSize, isLength, kindOf, largerBefore, measuredSizes, readLength, sayLength, tidyMeasures, unitFor, writeLength, wrongMeasures, type MeasureId } from './measures';
import shared from './measures.cases.json';

describe('the data', () => {
  it('has a drawing with every measurement, for every kind there is', () => {
    for (const { id, subcategories } of taxonomy)
      for (const sub of subcategories) {
        const kind = kindOf(id, sub.id)!;
        expect(kind.measures.length, sub.id).toBeGreaterThan(0);
        for (const m of kind.measures) expect(DRAWN[kind.drawing]?.lines[m], `${sub.id}: ${m}`).toBeDefined();
      }
  });
  it('says in every language what each one is and how to take it', () => {
    for (const id of Object.keys(rules.measures)) for (const [locale, all] of Object.entries(MESSAGES)) for (const key of [`measure.${id}`, `measure.${id}.how`]) expect(all[key], `${locale} ${key}`).toBeTruthy();
  });
  it('has limits that make sense', () => {
    for (const [id, m] of Object.entries(rules.measures)) expect(m.least < m.most && m.near > 0, id).toBe(true);
  });
});

describe('what is kept', () => {
  it.each(shared.cases as unknown as { name: string; category: string; subcategory: string; sizes: string[]; measures: Record<string, Record<string, number>>; kept?: object; refused?: boolean }[])('$name', ({ kept, refused, ...p }) => {
    expect(tidyMeasures(p)).toEqual(kept);
    expect(wrongMeasures(p)).toBe(!!refused);
  });
});

describe('a length', () => {
  it('is read in the unit it is typed in', () => {
    expect(readLength('52', 'chest')).toBe(520);
    expect(readLength(' 52,5 ', 'chest')).toBe(525);
    expect(readLength('20.5', 'chest', 'in')).toBe(521);
    expect(readLength('41', 'case')).toBe(41);
    expect(readLength('41', 'case', 'in')).toBe(41);
  });
  it('is nothing when it is not a number', () => {
    for (const text of ['', ' ', 'x', '-5', '5 2', '1e3', '5.123']) expect(readLength(text, 'chest'), text).toBeUndefined();
  });
  it('is said as people write it', () => {
    expect(sayLength(525, 'chest', 'en-GB')).toBe('52.5 cm');
    expect(sayLength(520, 'chest', 'fr-FR')).toMatch(/^52\scm$/);
    expect(sayLength(521, 'chest', 'en-US', 'in')).toBe('20.5 in');
    expect(sayLength(41, 'case', 'en-US', 'in')).toBe('41 mm');
    expect(writeLength(525, 'chest', 'fr-FR')).toBe('52,5');
  });
  it('comes back as it was typed', () => {
    for (const mm of [80, 275, 1105]) for (const intl of ['en-GB', 'fr-FR']) expect(readLength(writeLength(mm, 'length', intl), 'length')).toBe(mm);
  });
  it('has to make sense', () => {
    expect(isLength('chest', 520)).toBe(true);
    expect(isLength('chest', 52)).toBe(false);
    expect(isLength('chest', undefined)).toBe(false);
  });
  it('starts in inches only where people use them', () => {
    expect([unitFor('US'), unitFor('CM'), unitFor('FR')]).toEqual(['in', 'cm', 'cm']);
  });
});

const shirt = { category: 'clothing', subcategory: 'tops', sizes: ['S', 'M', 'L'], measures: { S: { chest: 500, length: 700 }, M: { chest: 520, length: 720 }, L: { chest: 540 } } };
describe('filling them in', () => {
  it('knows which sizes are done', () => {
    expect(measuredSizes(shirt)).toEqual(['S', 'M']);
    expect(measuredSizes({ ...shirt, measures: undefined })).toEqual([]);
    expect(measuredSizes({ ...shirt, category: '', subcategory: '' })).toEqual([]);
  });
  it('notices a size that is smaller than the one before it', () => {
    const slip = { ...shirt, measures: { ...shirt.measures, L: { chest: 450 } } };
    expect(largerBefore(slip, 'L', 'chest')).toBe('M');
    expect(largerBefore(shirt, 'L', 'chest')).toBeUndefined();
    expect(largerBefore(shirt, 'S', 'chest')).toBeUndefined();
    expect(largerBefore({ ...shirt, measures: { S: { chest: 520 }, L: { chest: 510 } } }, 'L', 'chest')).toBe('S');
  });
});

describe('the closest size', () => {
  const find = (mine: Partial<Record<MeasureId, number>>) => closestSize(shirt.sizes, shirt.measures, mine);
  it('is the one that differs least', () => {
    expect(find({ chest: 523 })).toEqual({ size: 'M', close: true, differences: [{ id: 'chest', by: 0 }] });
    expect(find({ chest: 533 })).toEqual({ size: 'L', close: true, differences: [{ id: 'chest', by: 7 }] });
  });
  it('is the larger one of two that are as close', () => expect(find({ chest: 510 })!.size).toBe('M'));
  it('leaves out a size that was not measured in full', () => expect(find({ chest: 540, length: 725 })).toMatchObject({ size: 'M', close: true, differences: [{ id: 'chest', by: -20 }, { id: 'length', by: 0 }] }));
  it('says when none is close', () => expect(find({ chest: 620 })).toEqual({ size: 'L', close: false, differences: [{ id: 'chest', by: -80 }] }));
  it('is not there without a number that makes sense, or with nothing to compare', () => {
    expect(find({})).toBeUndefined();
    expect(find({ chest: 5 })).toBeUndefined();
    expect(find({ sleeve: 200 })).toBeUndefined();
  });
});
