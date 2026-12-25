// When the shop is open: its week in shop.json, read in the shop's own time
// zone, wherever the shopper is. Kept apart from the pages that show it, which
// are built once and must not say "open now" for good.
import type { ShopHours, Span } from '@/lib/shop';
import settingsJson from '@/data/settings.json';

const { soon, step, lunch } = settingsJson.fields['shop.hours'];
const DAY = 24 * 60;

/** Minutes since midnight of a time such as 09:30. */
export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export const written = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** A day in two, with lunch between them, or a short break in the middle when it is not open around lunch; nothing when it is too short. */
export function withBreak([from, to]: Span): [Span, Span] | undefined {
  const [start, end] = [minutesOf(from), minutesOf(to)];
  const middle = Math.floor((start + end) / 2 / step) * step;
  const [stop, again] = from < lunch[0]! && to > lunch[1]! ? lunch.map(minutesOf) : [middle, middle + step];
  return start < stop! && again! < end ? [[from, written(stop!)], [written(again!), to]] : undefined;
}

/** What a clock in the zone shows: the day (0 is Monday) and the minutes since midnight. */
export function clockIn(zone: string, now: number): { day: number; minutes: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((p) => [p.type, p.value]));
  return { day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday!), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export type Opening =
  /** `soon`: it closes within the minutes in settings.json. */
  | { state: 'open'; until: string; soon: boolean }
  /** It never closes. */
  | { state: 'always' }
  /** `away`: how many days from today it opens again; `day` is which one. */
  | { state: 'closed'; at: string; away: number; day: number };

/** Whether the shop is open, and until when or from when. */
export function openingAt({ days }: ShopHours, zone: string, now: number): Opening {
  const { day, minutes } = clockIn(zone, now);
  const on = (away: number) => days[(day + away) % 7]!;
  const current = on(0).find(([from, to]) => minutesOf(from) <= minutes && minutes < minutesOf(to));
  if (current) {
    // Open past midnight is written as a day that ends at 24:00 and one that starts at 00:00.
    let [, until] = current;
    let away = 0;
    while (until === '24:00') {
      const next = on(away + 1).find(([from]) => from === '00:00');
      if (!next) break;
      if (++away > 7) return { state: 'always' };
      until = next[1];
    }
    return { state: 'open', until, soon: away * DAY + minutesOf(until) - minutes <= soon };
  }
  for (let away = 0; away <= 7; away++) {
    const next = on(away).find(([from]) => away > 0 || minutesOf(from) > minutes);
    if (next) return { state: 'closed', at: next[0], away, day: (day + away) % 7 };
  }
  throw new Error('A shop that is never open has no hours.');
}

/** The part of the day a drawing of the week covers, in whole hours: all its times, with an hour around them. */
export function rangeOf({ days }: ShopHours): [from: number, to: number] {
  const all = days.flat();
  const first = Math.min(...all.map(([from]) => minutesOf(from)));
  const last = Math.max(...all.map(([, to]) => minutesOf(to)));
  return [Math.max(0, Math.floor(first / 60) - 1), Math.min(24, Math.ceil(last / 60) + 1)];
}

/** 2024 began on a Monday, so day 0 is its first one. */
const dayAt = (day: number) => Date.UTC(2024, 0, 1 + day);
export const dayName = (day: number, intl: string, style: 'long' | 'short' = 'long') => new Intl.DateTimeFormat(intl, { weekday: style, timeZone: 'UTC' }).format(dayAt(day));
export const timeName = (time: string, intl: string) => new Intl.DateTimeFormat(intl, { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(dayAt(0) + minutesOf(time) * 60_000);
export const spanName = ([from, to]: Span, intl: string) => `${timeName(from, intl)} – ${timeName(to, intl)}`;

/** Whether the shopper's own clock shows another time than the shop's. */
export const elsewhere = (zone: string, now: number, own = Intl.DateTimeFormat().resolvedOptions().timeZone) => {
  const [a, b] = [clockIn(zone, now), clockIn(own, now)];
  return a.day !== b.day || a.minutes !== b.minutes;
};
