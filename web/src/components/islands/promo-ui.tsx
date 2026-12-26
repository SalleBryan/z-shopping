// A promo code as a ticket: what it gives on the stub, then its name, who it
// is for and how long, with the state it is in. Used in the list, in the
// panel of one code, and as the preview beside the form.
import type { ComponentChildren } from 'preact';
import type { I18n } from '@/lib/i18n';
import { dayText, overBecause, promoState, type PromoTerms, type ShopPromo } from '@/lib/promos';
import { shop } from '@/lib/shop';
import { TAG } from './product-list';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';

/** An amount in the shop's own currency, whatever the reader's is. */
export const inShop = ({ money }: Pick<I18n, 'money'>) => (units: number) => money(String(units), shop.currency);
const SHORT = { day: 'numeric', month: 'short' } as const;

/** The state a code is in, in words. */
export function stateText(promo: Partial<ShopPromo>, today: string, { t, intl }: I18n) {
  const state = promoState(promo, today);
  if (state !== 'over') return t(`promos.state.${state}`, { date: promo.starts ? dayText(intl, promo.starts, SHORT) : '' });
  return t(`promos.state.${overBecause(promo, today)}`, { date: promo.ends ? dayText(intl, promo.ends, SHORT) : '' });
}

const TONES = {
  on: ['lux-stats text-on-night', 'text-on-night/75', 'border-white/30', 'bg-white/14 text-on-night'],
  soon: ['lux-banner text-on-surface', 'text-on-surface-variant', 'border-brand/50', 'bg-surface text-on-surface ring-1 ring-brand/40 ring-inset'],
  over: ['bg-surface-container text-on-surface', 'text-on-surface-variant', 'border-outline', 'bg-surface-container-highest text-on-surface-variant'],
} as const;

/** `fresh`: light passes over it once; `draft`: it is not kept yet, so not running either. */
export function Ticket({ promo, today, i18n, fresh = false, draft = false, children }: { promo: Partial<ShopPromo> & Pick<PromoTerms, 'gives' | 'who'>; today: string; i18n: I18n; fresh?: boolean; draft?: boolean; children?: ComponentChildren }) {
  const { t, intl } = i18n;
  const cost = inShop(i18n);
  const state = promoState(promo, today);
  const [face, quiet, cut, tag] = TONES[state];
  const { gives, value, atLeast, who, ends, code } = promo;
  const worth = gives === 'delivery' ? '' : !value ? '–' : gives === 'amount' ? cost(value) : new Intl.NumberFormat(intl, { style: 'percent' }).format(value / 100);
  return (
    <span class={`promo-ticket relative isolate grid min-h-34 shrink-0 grid-cols-[7rem_minmax(0,1fr)] overflow-clip rounded-[1.5rem] text-left [--at:7rem] ${face}`}>
      {fresh && state === 'on' && <span aria-hidden="true" class="lux-sheen" />}
      <span class="flex flex-col items-center justify-center gap-1.5 px-3 text-center">
        {gives === 'delivery' ? (
          <SvgIcon name="local-shipping-outline-rounded" class={`size-9 ${state === 'over' ? '' : state === 'on' ? 'text-(--chart-1)' : 'text-brand'}`} />
        ) : (
          <span key={worth} class={`animate-pop-in font-display leading-none lining-nums ${worth.length < 6 ? 'text-headline-l' : worth.length < 9 ? 'text-title-l' : 'text-title-m'}`}>{worth}</span>
        )}
        <span class={`text-label-m tracking-[0.12em] uppercase ${quiet}`}>{t(gives === 'delivery' ? 'promos.delivery' : 'promos.off')}</span>
      </span>
      <span aria-hidden="true" class={`promo-cut absolute inset-y-4 left-(--at) ${cut}`} />
      <span class="flex min-w-0 flex-col justify-center gap-1.5 py-4 pr-4 pl-5">
        <span class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          <span class={`min-w-0 font-display text-title-l leading-tight tracking-[0.08em] wrap-anywhere ${code ? '' : 'opacity-55'}`}>{code || t('promos.yourCode')}</span>
          {!(draft && state === 'on') && <span class={`${TAG} ${tag}`}>{stateText(promo, today, i18n)}</span>}
        </span>
        <span class={`text-body-m ${quiet}`}>
          {[atLeast ? t('promos.fromBag', { amount: cost(atLeast) }) : t('promos.anyBag'), who !== 'all' && t(`promo.for.${who}`)].filter(Boolean).join(' · ')}
          {state !== 'over' && <span class="block">{ends ? t('promos.until', { date: dayText(intl, ends) }) : t('promos.noEnd')}</span>}
        </span>
        {children}
      </span>
    </span>
  );
}

/** How often a code was used, and against its limit when it has one. */
export function Uses({ promo: { used, most }, i18n: { t } }: { promo: ShopPromo; i18n: I18n }) {
  return (
    <span class="flex flex-col gap-1.5 pt-0.5">
      {!!most && (
        <span aria-hidden="true" class="h-1 overflow-hidden rounded-full bg-current/20">
          <span class="lux-meter block h-full rounded-full bg-current" style={{ '--meter': Math.min(1, used / most) }} />
        </span>
      )}
      <span class="text-label-l font-medium tabular-nums">{most ? t('promos.usedOf', { used, most }) : used ? t('promos.used', { count: used }) : t('promos.unused')}</span>
    </span>
  );
}

/** One figure of a code, whose basis is told under the pointer. */
export const Figure = ({ label, value, tip }: { label: string; value: string; tip: string }) => (
  <span class="flex min-w-0 flex-col gap-1 rounded-[1.25rem] bg-surface-container p-3.5" data-tooltip={tip} tabIndex={0}>
    <span class={`${LABEL} tracking-[0.08em]! text-on-surface-variant`}>{label}</span>
    <span class="font-display text-title-l leading-tight whitespace-nowrap lining-nums tabular-nums">{value}</span>
  </span>
);
