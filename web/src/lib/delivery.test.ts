import { describe, expect, it } from 'vitest';
import { addWorkingDays, deliveryEstimate, isLate, weekendOf } from '@/lib/delivery';
import { cases } from '@/lib/delivery.cases.json';

const statuses = [
  { id: 'PENDING_PAYMENT', step: 0 },
  { id: 'PAID', step: 1 },
  { id: 'CONFIRMED', step: 1 },
  { id: 'SHIPPED', step: 3 },
  { id: 'DELIVERED', step: 4 },
  { id: 'CANCELLED', step: -1 },
];
const day = (iso: string) => new Date(`${iso}T10:00:00`);
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

describe('delivery estimate', () => {
  it('skips weekends when counting working days', () => {
    // Thursday 3 Dec 2026 plus 3 working days is Tuesday 8 Dec.
    expect(ymd(addWorkingDays(day('2026-12-03'), 3))).toBe('2026-12-08');
    expect(ymd(addWorkingDays(day('2026-12-04'), 1))).toBe('2026-12-07');
  });

  it('uses the weekend of the country it goes to', () => {
    expect(weekendOf('CM')).toEqual([6, 0]);
    expect(weekendOf('EG')).toEqual([5, 6]);
    expect(weekendOf('not a country')).toEqual([6, 0]);
    // Thursday 3 Dec 2026 plus one working day in Egypt is Sunday.
    expect(ymd(addWorkingDays(day('2026-12-03'), 1, weekendOf('EG')))).toBe('2026-12-06');
  });

  it.each(cases)('promises $last for $days working days from $since in $country', ({ since, days, country, last }) => {
    expect(ymd(addWorkingDays(day(since), days, weekendOf(country)))).toBe(last);
  });

  it('is late from noon the day after the last one promised, until it arrives', () => {
    const at = day('2026-12-01').toISOString();
    const order = { status: 'SHIPPED', createdAt: at, history: [{ status: 'PAID', at }] };
    const estimate = deliveryEstimate(order, statuses, [3, 5]);
    expect(isLate(estimate, new Date('2026-12-08T20:00:00'))).toBe(false);
    expect(isLate(estimate, new Date('2026-12-09T11:59:00'))).toBe(false);
    expect(isLate(estimate, new Date('2026-12-09T12:00:00'))).toBe(true);
    const later = new Date('2027-01-31T12:00:00');
    expect(isLate(deliveryEstimate({ ...order, status: 'DELIVERED' }, statuses, [3, 5]), later)).toBe(false);
    expect(isLate(deliveryEstimate({ ...order, status: 'CANCELLED' }, statuses, [3, 5]), later)).toBe(false);
    expect(isLate(deliveryEstimate({ ...order, status: 'PENDING_PAYMENT' }, statuses, [3, 5]), later)).toBe(false);
  });

  it('counts the window from when payment was confirmed', () => {
    const e = deliveryEstimate(
      { status: 'SHIPPED', createdAt: day('2026-11-30').toISOString(), history: [{ status: 'PAID', at: day('2026-12-01').toISOString() }] },
      statuses,
      [3, 5],
    );
    expect(e?.kind).toBe('window');
    if (e?.kind === 'window') {
      expect(ymd(e.from)).toBe('2026-12-04');
      expect(ymd(e.to)).toBe('2026-12-08');
    }
  });

  it('counts from the confirmation of an order paid on delivery', () => {
    const e = deliveryEstimate({ status: 'CONFIRMED', createdAt: day('2026-11-20').toISOString(), history: [{ status: 'CONFIRMED', at: day('2026-12-01').toISOString() }] }, statuses, [1, 2]);
    expect(e?.kind === 'window' && ymd(e.from)).toBe('2026-12-02');
  });

  it('gives only the number of days while payment is pending', () => {
    expect(deliveryEstimate({ status: 'PENDING_PAYMENT', createdAt: day('2026-12-01').toISOString() }, statuses, [1, 2])).toEqual({ kind: 'afterPayment', from: 1, to: 2 });
  });

  it('shows when a delivered order arrived and promises nothing when cancelled', () => {
    const at = day('2026-12-02').toISOString();
    expect(deliveryEstimate({ status: 'DELIVERED', createdAt: at, history: [{ status: 'DELIVERED', at }] }, statuses, [3, 5])).toEqual({ kind: 'delivered', at: new Date(at) });
    expect(deliveryEstimate({ status: 'CANCELLED', createdAt: at }, statuses, [3, 5])).toBeNull();
  });
});
