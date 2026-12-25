// The shop as it is seen from the street (global.css, "The facade"), with its
// lights on and its door open while it is, and its week as a drawing. For the
// About page, and beside the settings it is made from.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { clockIn, dayName, minutesOf, openingAt, rangeOf, spanName, timeName, type Opening } from '@/lib/hours';
import type { I18n } from '@/lib/i18n';
import { shop, type ShopHours } from '@/lib/shop';
import { Door, Emblem, useSeen } from './stage';

/** The time, once the page runs in a browser: it was built at another. Again every half minute. */
export function useNow(): number | undefined {
  const [now, setNow] = useState<number>();
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** "Open now, until 18:00". `online`: nobody comes, so it is about when it answers. */
export function openingText(o: Opening, online: boolean, { t, intl }: Pick<I18n, 't' | 'intl'>): string {
  const kind = online ? 'answers' : 'open';
  if (o.state === 'always') return t(`hours.${kind}.always`);
  if (o.state === 'open') return t(`hours.${kind}.${o.soon ? 'soon' : 'until'}`, { time: timeName(o.until, intl) });
  return t(`hours.${kind}.${o.away === 0 ? 'later' : o.away === 1 ? 'tomorrow' : 'day'}`, { time: timeName(o.at, intl), day: dayName(o.day, intl) });
}

/** What hangs on the door. A shop nobody visits takes orders at any time, so it is never "closed". */
export const doorSign = (o: Opening | undefined, online: boolean, { t }: Pick<I18n, 't'>): string | undefined => (o ? t(`hours.sign.${online ? 'online' : o.state === 'closed' ? 'closed' : 'open'}`) : undefined);

/** `open` is undefined when the shop has not said when it is. `photos`: what is in its windows. */
export function Facade({ open, sign, photos, class: className = '' }: { open?: boolean; /** What hangs on the door. */ sign?: string; photos: string[]; class?: string }) {
  const [ref, seen] = useSeen();
  const lit = seen && open !== false;
  return (
    <div ref={ref} aria-hidden="true" data-lit={lit || undefined} class={`lux-facade ${className}`}>
      <div class="lux-facade-sign">
        <Emblem id="facade" class="size-9" />
        <span class="lux-facade-name line-clamp-2 font-display">{shop.wordmark ?? shop.name}</span>
      </div>
      <div class="lux-ground">
        <span class="lux-awning" />
        {[0, 1].map((i) => (
          <span key={i} class={`lux-facade-window ${i ? 'order-3' : 'order-1'}`}>
            {photos[i] && <img src={photos[i]} alt="" width={200} height={250} decoding="async" />}
          </span>
        ))}
        <span class="relative order-2">
          <Door open={seen && !!open} class="rounded-b-none" />
          {sign && (
            <span key={sign} class="lux-doorsign whitespace-nowrap">
              {sign}
            </span>
          )}
        </span>
      </div>
      <span class="lux-facade-street" />
    </div>
  );
}

/** Each day of the week with its times, and where they are in the day; today stands out, with the time it is there. */
export function Week({ hours, zone, now, i18n: { t, intl } }: { hours: ShopHours; zone: string; now?: number; i18n: I18n }) {
  const [first, last] = rangeOf(hours);
  const clock = now === undefined ? undefined : clockIn(zone, now);
  const at = (minutes: number) => `${Math.round(((minutes / 60 - first) / (last - first)) * 1000) / 10}%`;
  return (
    <ol class="grid grid-cols-[auto_minmax(2.5rem,1fr)_auto] gap-x-3 gap-y-0.5">
      {hours.days.map((day, i) => {
        const today = clock?.day === i;
        return (
          <li key={i} aria-current={today ? 'date' : undefined} class={`col-span-3 grid grid-cols-subgrid items-center rounded-xl px-2.5 py-1.5 text-body-m ${today ? 'bg-surface-container-highest font-medium' : ''}`}>
            <span>
              <span class="sr-only">{dayName(i, intl)}</span>
              <span aria-hidden="true" class="first-letter:uppercase inline-block">{dayName(i, intl, 'short')}</span>
            </span>
            <svg aria-hidden="true" class="h-2 w-full overflow-visible">
              <rect width="100%" height="2" y="3" rx="1" fill="currentColor" opacity="0.14" />
              {day.map(([from, to]) => (
                <rect key={from} class="lux-week-open" x={at(minutesOf(from))} width={`${((minutesOf(to) - minutesOf(from)) / 60 / (last - first)) * 100}%`} height="8" rx="4" />
              ))}
              {today && clock!.minutes >= first * 60 && clock!.minutes <= last * 60 && <circle class="lux-week-now" cx={at(clock!.minutes)} cy="4" r="6" />}
            </svg>
            <span class={`flex flex-col items-end tabular-nums ${day.length ? '' : 'text-on-surface-variant'}`}>
              {day.length ? day.map((span) => <span key={span[0]}>{spanName(span, intl)}</span>) : t('hours.closed')}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** What the shop is now, or undefined when it has not said, or before the page runs. */
export const openingNow = (hours: ShopHours | null | undefined, zone: string, now?: number): Opening | undefined => (hours && now !== undefined ? openingAt(hours, zone, now) : undefined);

/** A light beside what is true now. */
export const Lamp = ({ on, children }: { on: boolean; children: ComponentChildren }) => (
  <span class="inline-flex items-center gap-2.5">
    <span aria-hidden="true" data-on={on || undefined} class="lux-lamplight" />
    {children}
  </span>
);
