// The days of a month as a calendar shows them, in weeks that start on the
// day they do where the reader is. Days are written as 2026-12-31.
import { dayAfter } from '@/lib/promos';

/** The first day of the week in a language, 0 being Sunday. */
export function weekStart(intl: string): number {
  const locale = new Intl.Locale(intl) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
  return (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay ?? 1;
}
export const monthOf = (day: string) => day.slice(0, 7);
/** The same day of another month, or its last day when that is shorter. */
export function monthsAfter(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last))).toISOString().slice(0, 10);
}
/** Whole weeks that hold a month, with the days of its neighbours at both ends. */
export function weeksOf(month: string, start: number): string[][] {
  const first = `${month}-01`;
  const before = (new Date(first).getUTCDay() - (start % 7) + 7) % 7;
  const from = dayAfter(first, -before);
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  return Array.from({ length: Math.ceil((before + days) / 7) }, (_, week) => Array.from({ length: 7 }, (_, i) => dayAfter(from, week * 7 + i)));
}
