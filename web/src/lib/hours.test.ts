import { describe, expect, it } from 'vitest';
import { clockIn, dayName, elsewhere, openingAt, rangeOf, spanName, withBreak } from '@/lib/hours';
import type { ShopHours, Span } from '@/lib/shop';
import { zonesIn } from '@/lib/zones';

const work: Span[] = [['09:00', '12:30'], ['14:00', '18:00']];
const week: ShopHours = { days: [work, work, work, work, work, [['10:00', '16:00']], []] };
const DOUALA = 'Africa/Douala';
/** A moment of the week of Monday 21 December 2026, in UTC; Douala is an hour ahead. */
const at = (day: number, time: string) => Date.parse(`2026-12-${20 + day}T${time}:00Z`);

describe('whether it is open', () => {
  it.each([
    ['in the morning', at(1, '09:00'), { state: 'open', until: '12:30', soon: false }],
    ['the minute it opens', at(1, '08:00'), { state: 'open', until: '12:30', soon: false }],
    ['half an hour before it closes', at(1, '11:00'), { state: 'open', until: '12:30', soon: true }],
    ['the minute it closes', at(1, '11:30'), { state: 'closed', at: '14:00', away: 0, day: 0 }],
    ['before it opens', at(1, '05:00'), { state: 'closed', at: '09:00', away: 0, day: 0 }],
    ['in the evening', at(1, '20:00'), { state: 'closed', at: '09:00', away: 1, day: 1 }],
    ['over the closed Sunday', at(6, '18:00'), { state: 'closed', at: '09:00', away: 2, day: 0 }],
    ['already the next day there', at(7, '23:30'), { state: 'closed', at: '09:00', away: 0, day: 0 }],
  ])('%s', (_, now, opening) => expect(openingAt(week, DOUALA, now)).toEqual(opening));

  it('past midnight, until it really closes', () => {
    const late: ShopHours = { days: [[['20:00', '24:00']], [['00:00', '02:00']], [], [], [], [], []] };
    expect(openingAt(late, DOUALA, at(1, '20:00'))).toEqual({ state: 'open', until: '02:00', soon: false });
    expect(openingAt(late, DOUALA, at(2, '00:45'))).toEqual({ state: 'open', until: '02:00', soon: true });
    expect(openingAt(late, DOUALA, at(2, '01:30'))).toEqual({ state: 'closed', at: '20:00', away: 6, day: 0 });
  });
  it('day and night', () => expect(openingAt({ days: Array.from({ length: 7 }, (): Span[] => [['00:00', '24:00']]) }, DOUALA, at(3, '12:00'))).toEqual({ state: 'always' }));
  it('one day a week, after it closed', () => expect(openingAt({ days: [[['09:00', '10:00']], [], [], [], [], [], []] }, DOUALA, at(1, '12:00'))).toEqual({ state: 'closed', at: '09:00', away: 7, day: 0 }));
  it('by the clock of the shop, summer time included', () => {
    expect(clockIn('Europe/Paris', Date.parse('2026-07-01T10:00:00Z'))).toEqual({ day: 2, minutes: 12 * 60 });
    expect(clockIn('Europe/Paris', Date.parse('2026-12-23T10:00:00Z'))).toEqual({ day: 2, minutes: 11 * 60 });
    expect(elsewhere('Europe/Paris', Date.parse('2026-12-23T10:00:00Z'), DOUALA)).toBe(false);
    expect(elsewhere('Europe/Paris', Date.parse('2026-07-01T10:00:00Z'), DOUALA)).toBe(true);
  });
});

describe('how it is shown', () => {
  it('draws all its times, with an hour around them', () => {
    expect(rangeOf(week)).toEqual([8, 19]);
    expect(rangeOf({ days: [[['00:00', '24:00']], [], [], [], [], [], []] })).toEqual([0, 24]);
  });
  it('starts the week on Monday', () => expect([dayName(0, 'en-GB'), dayName(6, 'fr-FR')]).toEqual(['Monday', 'dimanche']));
  it('writes times as they are written there', () => expect(spanName(['09:00', '18:30'], 'fr-FR')).toBe('09:00 – 18:30'));
});

describe('a break in the day', () => {
  it.each([
    ['lunch', ['09:00', '18:00'], [['09:00', '12:00'], ['14:00', '18:00']]],
    ['in the middle of an evening', ['17:00', '24:00'], [['17:00', '20:30'], ['21:00', '24:00']]],
    ['in the middle of a morning', ['08:00', '12:00'], [['08:00', '10:00'], ['10:30', '12:00']]],
    ['none in half an hour', ['09:00', '09:30'], undefined],
  ])('%s', (_, day, both) => expect(withBreak(day as Span)).toEqual(both));
});

describe('the clocks of a country', () => {
  it('has one for most', () => {
    expect(zonesIn('CM').map((z) => z.id)).toEqual([DOUALA]);
    expect(zonesIn('FR').map((z) => z.id)).toEqual(['Europe/Paris']);
  });
  it('has several for some, named after their cities', () => {
    const spain = zonesIn('ES');
    expect(spain).toHaveLength(2);
    expect(spain[0]!.cities).toContain('Madrid');
    expect(spain[1]!.cities).toEqual(['Canary']);
    expect(zonesIn('US').length).toBeGreaterThan(5);
  });
});
