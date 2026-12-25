// The plans side by side, each with what it adds to the one below it: on a
// shop's page and where a shop is made.
import type { ComponentChildren } from 'preact';
import type { I18n } from '@/lib/i18n';
import { FEATURE_ICONS, featuresOf, PLANS, type Feature } from '@/lib/plan';
import type { StatusIcons } from './orders-ui';
import { TAG } from './product-list';
import { SvgIcon } from './SvgIcon';
import { haptic } from './ui';

/** Features, a line each. */
export function Lines({ features, icons, text }: { features: Feature[]; icons: StatusIcons; text: (f: Feature) => ComponentChildren }) {
  return (
    <ul class="flex flex-col gap-2 text-body-m">
      {features.map((f) => (
        <li key={f} class="flex items-start gap-2.5">
          <SvgIcon body={icons[FEATURE_ICONS[f]]} class="mt-0.5 size-4.5 shrink-0" />
          <span class="min-w-0">{text(f)}</span>
        </li>
      ))}
    </ul>
  );
}

/** `now`: the plan it is on. */
export function PlanCards({ plan, now, labelledBy, onPick, icons, i18n: { t } }: { plan: string; now?: string; labelledBy: string; onPick: (plan: string) => void; icons: StatusIcons; i18n: I18n }) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} class="grid grid-cols-[minmax(0,1fr)] gap-2.5 min-[30rem]:grid-cols-3 md:max-lg:grid-cols-[minmax(0,1fr)]">
      {PLANS.map((p) => (
        <label key={p} class="cursor-pointer">
          <input type="radio" name="plan" value={p} checked={p === plan} onChange={() => (onPick(p), haptic(6))} class="peer sr-only" />
          <span class="state-layer flex h-full flex-col gap-2.5 rounded-2xl border border-outline-variant p-4 transition-[border-color,background-color] duration-(--duration-effects) peer-checked:border-on-surface peer-checked:bg-surface-container-low peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary">
            <span class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <span class="font-display text-title-l">{t(`shops.plan.${p}`)}</span>
              {p === now && <span class={`${TAG} bg-inverse-surface text-inverse-on-surface`}>{t('shops.plan.now')}</span>}
            </span>
            <span class="text-body-m text-on-surface-variant">{t(p === PLANS[0] ? 'shops.plan.base' : 'shops.plan.adds', { plan: t(`shops.plan.${PLANS[PLANS.indexOf(p) - 1] ?? p}`) })}</span>
            {featuresOf(p).length > 0 && <Lines features={featuresOf(p)} icons={icons} text={(f) => t(`plan.${f}`)} />}
          </span>
        </label>
      ))}
    </div>
  );
}
