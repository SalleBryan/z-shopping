// The pictures of the daily summary: the days as bars that also choose the one
// shown, and the pouch of cash someone still has.
import type { I18n } from '@/lib/i18n';
import { dayText } from '@/lib/promos';
import { daysAfter, rules, type SummaryDay } from '@/lib/summary';
import { haptic } from './fields';
import { useSeen } from './stage';

/** One bar for each of the last days; the line is what a usual day sells. */
export function DayBars({ days, today, at, usual, amount, onPick, i18n: { t, intl } }: { days: SummaryDay[]; today: string; at: string; usual?: number; amount: (cents: number) => string; onPick: (day: string) => void; i18n: I18n }) {
  const [ref, seen] = useSeen();
  const shown = Array.from({ length: rules.chart }, (_, i) => daysAfter(today, i + 1 - rules.chart)).map((day) => ({ day, sold: days.find((d) => d.day === day)?.sales }));
  const most = Math.max(...shown.map((d) => d.sold ?? 0), usual ?? 0, 1);
  return (
    <div ref={ref} class="flex min-w-0 flex-col gap-1">
      <div class="relative">
        <div role="group" aria-label={t('summary.days')} class="grid grid-cols-[repeat(14,minmax(0,1fr))]">
          {shown.map(({ day, sold }, i) => {
            const here = day === at;
            const name = dayText(intl, day, { weekday: 'long', day: 'numeric', month: 'long' });
            return (
              <button
                key={day}
                type="button"
                disabled={sold === undefined}
                aria-pressed={here}
                aria-label={`${name}: ${sold === undefined ? t('summary.before') : amount(sold)}`}
                data-tooltip={sold === undefined ? t('summary.before') : `${name}: ${amount(sold)}`}
                onClick={() => (onPick(day), haptic(6))}
                class="group flex min-w-0 flex-col items-stretch gap-1.5 rounded-xl px-px pb-1 outline-offset-0 transition-colors duration-(--duration-effects) enabled:hover:bg-on-surface/6"
              >
                <span class="relative flex h-24 items-end justify-center border-b border-on-surface/25 sm:h-28 xl:h-32">
                  <span
                    class={`w-full max-w-5 origin-bottom rounded-t-[4px] transition-[scale,background-color] duration-700 ease-(--ease-spatial) motion-reduce:transition-none ${seen ? '' : 'scale-y-0'} ${sold === undefined ? 'bg-on-surface/10' : here ? 'bg-brand' : 'bg-brand/40 group-hover:bg-brand/65'}`}
                    style={{ height: sold ? `max(4px, ${(sold / most) * 100}%)` : '2px', transitionDelay: seen ? `${i * 30}ms, 0ms` : '0ms' }}
                  />
                </span>
                <span class={`mx-auto grid size-6 place-items-center rounded-full text-label-m max-[24rem]:size-5 max-[24rem]:text-[0.6875rem] tabular-nums transition-colors duration-(--duration-effects) ${here ? 'bg-inverse-surface font-semibold text-inverse-on-surface' : sold === undefined ? 'text-on-surface-variant/50' : 'text-on-surface-variant'}`}>{Number(day.slice(8))}</span>
              </button>
            );
          })}
        </div>
        {!!usual && (
          <span aria-hidden="true" class="pointer-events-none absolute inset-x-0 top-0 h-24 sm:h-28 xl:h-32">
            <span class={`absolute inset-x-0 border-t border-dashed border-on-surface/55 transition-opacity delay-500 duration-500 ${seen ? '' : 'opacity-0'}`} style={{ bottom: `${(usual / most) * 100}%` }} />
          </span>
        )}
      </div>
      {!!usual && (
        <p class="flex items-center gap-2 text-label-m text-on-surface-variant" data-tooltip={t('summary.usualTip', { days: rules.usual.over })}>
          <span aria-hidden="true" class="w-5 border-t border-dashed border-on-surface/55" />
          {t('summary.usual', { amount: amount(usual) })}
        </p>
      )}
    </div>
  );
}
