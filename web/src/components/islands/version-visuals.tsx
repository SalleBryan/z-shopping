// The platform as a street (global.css, "The street"): each shop a house in
// its colour, a floor for each step of its plan, that lights up and opens its
// door once it has the newest version. And the way from one version to another.
import { useEffect, useRef } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { PLANS } from '@/lib/plan';
import { emblemOf, type ShopFacts } from '@/lib/shops';
import { shadesOf } from '@/lib/theme.mjs';
import { standing, underWay, versionName, type Release } from '@/lib/versions';
import { useSeen } from './stage';
import { SvgIcon } from './SvgIcon';
import { Door } from './team-visuals';

export function Street({ shops, to, at, onPick, i18n: { t } }: { shops: ShopFacts[]; to: string; /** The one that is meant, if one is. */ at?: string; onPick: (id: string) => void; i18n: I18n }) {
  const [ref, seen] = useSeen();
  const row = useRef<HTMLUListElement>(null);
  // Whoever is meant comes into view, without moving the page.
  useEffect(() => {
    const house = at && row.current?.querySelector<HTMLElement>(`[data-shop="${at}"]`);
    if (house) row.current!.scrollTo({ left: house.offsetLeft - (row.current!.clientWidth - house.offsetWidth) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [at]);
  return (
    <div ref={ref} class="lux-street" data-way={shops.some(underWay) || undefined}>
      <ul ref={row} class="scroll-row relative flex snap-none items-end gap-2 overflow-x-auto px-1 pt-3" aria-label={t('updates.street')}>
        {shops.map((s, i) => {
          const state = standing(s, to);
          const has = state === 'has';
          const shade = shadesOf(s.themeSeed);
          return (
            <li key={s.id} data-shop={s.id} class="shrink-0 first:ml-auto last:mr-auto">
              <button
                type="button"
                data-lit={(has && seen) || undefined}
                data-way={underWay(s) || undefined}
                data-at={s.id === at || undefined}
                data-tooltip={`${s.name}: ${t(`updates.state.${state}`)}`}
                aria-label={`${s.name}: ${t(`updates.state.${state}`)}`}
                onClick={() => onPick(s.id)}
                class="lux-home"
                style={{ '--d': i, '--wall': shade(24, 27), '--wall-deep': shade(17, 20), '--trim': shade(28, 72) }}
              >
                <img src={emblemOf(s)} alt="" width={40} height={40} decoding="async" class="mx-auto size-9" />
                <span class="lux-home-walls">
                  {PLANS.slice(0, PLANS.indexOf(s.plan) + 1).map((p) => (
                    <span key={p} class="lux-home-floor">
                      <span class="lux-pane" />
                      <span class="lux-pane" />
                    </span>
                  ))}
                  <span class="lux-home-ground">
                    <span class="lux-awning" />
                    <Door open={has && seen} class="h-11 w-7 rounded-b-none" />
                    {(state === 'stuck' || state === 'held') && (
                      <span class="absolute inset-x-0 bottom-2 mx-auto grid size-6 animate-pop-in place-items-center rounded-full bg-(--on-night) text-(--night)">
                        <SvgIcon name={state === 'stuck' ? 'error-outline-rounded' : 'pause-rounded'} class="size-4" />
                      </span>
                    )}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <span aria-hidden="true" class="lux-street-road" />
    </div>
  );
}

const STOPS = 4;
/** The versions between the one a shop has and the newest, as stops on a line. */
export function Way({ facts: s, releases, i18n }: { facts: ShopFacts; releases: Release[]; i18n: I18n }) {
  const { t } = i18n;
  const from = releases.findIndex((r) => r.id === s.version);
  // Of a long way, the first stop and the last ones.
  const all = releases.slice(0, from < 0 ? 1 : from + 1).reverse();
  const stops = all.length > STOPS ? [all[0]!, ...all.slice(1 - STOPS)] : all;
  const known = from >= 0;
  const list = known ? stops.map((r) => r.id) : ['', releases[0]!.id];
  const to = s.update && list.indexOf(s.update.to);
  return (
    <ol class="flex items-start" aria-label={t('updates.way')}>
      {list.map((id, i) => {
        const here = !i;
        const last = i === list.length - 1;
        const coming = !!to && to > 0 && i <= to && !here && underWay(s);
        return (
          <li key={id} class={`relative flex flex-col gap-1.5 ${last && list.length > 1 ? 'w-5 shrink-0 items-end' : 'min-w-0 flex-1'}`} aria-current={here ? 'step' : undefined}>
            {!last && <span aria-hidden="true" class="lux-leg" data-coming={(!!to && to > i && underWay(s)) || undefined} />}
            <span aria-hidden="true" class={`relative grid size-5 place-items-center rounded-full border-2 ${here ? 'border-brand bg-brand text-surface' : coming ? 'border-brand bg-surface' : 'border-outline-variant bg-surface'}`}>
              {here && known && <SvgIcon name="check-rounded" class="size-3.5" />}
            </span>
            {(here || last) && (
              <span class={`text-label-m whitespace-nowrap ${here ? 'text-on-surface' : 'text-on-surface-variant'}`}>
                {here && <span class="sr-only">{t('updates.now')} </span>}
                {id ? versionName(id, i18n) : t('updates.unknown')}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
