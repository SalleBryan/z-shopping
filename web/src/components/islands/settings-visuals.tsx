// What a setting looks like to customers, drawn beside it and following every
// change: the foot of the shop for its description, a receipt for who sells,
// a dial of days for the return terms. And the shop's seal, which is stamped
// when something is published. The looks are in global.css ("Management pages").
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { emblemSvg } from '@/lib/logo';
import { shop, type Business } from '@/lib/shop';
import { SvgIcon } from './SvgIcon';
import { useCountUp } from './ui';

const LABEL = 'text-label-m tracking-[0.2em] uppercase';

const Emblem = ({ id, class: className }: { id: string; class: string }) => <span class={`block shrink-0 ${className}`} dangerouslySetInnerHTML={{ __html: emblemSvg(id, 'size-full') }} />;

/** True from the first time the element is on screen, so that nothing moves before it is looked at. */
function useSeen() {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver((all) => all.some((x) => x.isIntersecting) && (setSeen(true), watch.disconnect()), { threshold: 0.3 });
    if (ref.current) watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, seen] as const;
}

/** The fields of a setting, and beside them (below, when it is narrow) what they lead to. */
export const Beside = ({ stage, children }: { stage: ComponentChildren; children: ComponentChildren }) => (
  <div class="grid grid-cols-[minmax(0,1fr)] gap-4 @3xl:grid-cols-[minmax(0,1fr)_18rem] @3xl:gap-5">
    <div class="@container flex min-w-0 flex-col gap-4">{children}</div>
    <div class="min-w-0">
      <div class="@3xl:sticky @3xl:top-20">{stage}</div>
    </div>
  </div>
);

/** The warm, slowly moving stage of the shop's banners, with one thing on it. */
function Stage({ label, detail, children }: { label: string; detail?: string; children: ComponentChildren }) {
  return (
    <section class="lux-banner relative isolate flex flex-col gap-3 overflow-clip rounded-[1.25rem] p-4">
      <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
      <h3 class="flex items-baseline justify-between gap-3 text-on-surface-variant">
        <span class={LABEL}>{label}</span>
        {detail && (
          <span key={detail} class="animate-fade-in font-display text-title-s first-letter:uppercase">
            {detail}
          </span>
        )}
      </h3>
      {children}
    </section>
  );
}

/** The foot of the shop's pages, where its description is. */
export function ShopFront({ text, language, front, i18n: { t } }: { text: string; language?: string; front: string; i18n: I18n }) {
  return (
    <Stage label={t('settings.sees')} detail={language}>
      <div class="mx-auto w-full max-w-sm overflow-clip rounded-xl bg-surface shadow-[0_18px_36px_-20px_rgb(0_0_0/0.55)] ring-1 ring-brand/30">
        <div aria-hidden="true" class="h-16 overflow-clip @3xl:h-14 @5xl:h-16">
          <img src={front} alt="" width={640} height={320} class="lux-settle size-full object-cover" />
        </div>
        <div class="flex flex-col gap-2 bg-inverse-surface p-4 text-inverse-on-surface">
          <span aria-hidden="true" class="flex items-center gap-2">
            <Emblem id="front" class="size-7" />
            <span class="truncate font-display text-title-m tracking-[0.2em]">{shop.wordmark ?? shop.name}</span>
          </span>
          <p class="min-h-10 text-body-m wrap-anywhere opacity-85">{text}</p>
        </div>
      </div>
    </Stage>
  );
}

/** The head of a receipt, coming out of the till the first time it is seen. */
export function PaperReceipt({ seller, i18n: { t, l } }: { seller: Business | null; i18n: I18n }) {
  const [ref, seen] = useSeen();
  const lines = [...(seller?.address ?? []), seller?.phone, seller?.email].filter((x): x is string => !!x?.trim());
  const ids = (seller?.ids ?? []).filter((x) => x.value.trim());
  return (
    <Stage label={t('settings.reads')}>
      <div ref={ref} class="mx-auto w-full max-w-xs pb-2">
        <span aria-hidden="true" class="block h-1.5 rounded-full bg-on-surface/75 shadow-inner" />
        <div class="-mt-[3px] overflow-clip px-2 pb-3">
          <div class={`lux-paper-shadow ${seen ? 'lux-print' : '-translate-y-full'}`}>
            <div class="lux-paper flex flex-col gap-3 bg-surface-container-lowest px-4 pt-6 pb-7 text-body-m text-on-surface scheme-light">
              <div class="flex items-center justify-between gap-2 border-b border-brand/50 pb-3">
                <Emblem id="paper" class="size-8" />
                <span class="font-display text-title-l leading-none">{t('receipt.title')}</span>
              </div>
              <p class="wrap-anywhere">
                <span class="block text-label-m tracking-[0.16em] text-on-surface-variant uppercase">{t('receipt.seller')}</span>
                <span class="block font-medium">{seller?.name.trim() || shop.name}</span>
                {lines.map((x, i) => (
                  <span key={i} class="block animate-fade-in">
                    {x}
                  </span>
                ))}
                {ids.map((x, i) => (
                  <span key={`id${i}`} class="block animate-fade-in">
                    {l(x.label)} {x.value}
                  </span>
                ))}
              </p>
              {/* Where the pieces and their prices go. */}
              <span aria-hidden="true" class="flex flex-col gap-2 border-t border-dashed border-outline-variant pt-3">
                {['w-3/5', 'w-2/5'].map((w) => (
                  <span key={w} class="flex justify-between">
                    <span class={`h-1.5 rounded-full bg-outline-variant/70 ${w}`} />
                    <span class="h-1.5 w-1/6 rounded-full bg-outline-variant/70" />
                  </span>
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>
    </Stage>
  );
}

/** Beyond this many days a mark is a week, so the marks stay apart. */
const MOST_MARKS = 100;

/** A dial with one mark for each day, lit one after another; the number counts along. */
function Dial({ days, working = false, caption, i18n: { t } }: { days: number; working?: boolean; caption: string; i18n: I18n }) {
  const [ref, seen] = useSeen();
  const count = useCountUp(seen ? days : 0);
  const weeks = days > MOST_MARKS;
  const marks = weeks ? Math.ceil(days / 7) : days;
  // "21 days" with its number taken out, since the number is drawn on its own.
  const unit = t(`return.period.${working ? 'working' : 'days'}`, { count: days }).replace(String(days), '').trim();
  return (
    <div ref={ref} class="flex min-w-0 flex-col items-center gap-2 text-center" data-tooltip={t(`settings.dial.${weeks ? 'week' : working ? 'working' : 'day'}`)}>
      <div class="relative aspect-square w-full max-w-36">
        <svg viewBox="0 0 120 120" aria-hidden="true" class="absolute inset-0 size-full overflow-visible">
          <circle cx="60" cy="60" r="44" fill="none" stroke="currentColor" stroke-opacity="0.14" />
          {seen && (
            <g key={marks}>
              {Array.from({ length: marks }, (_, i) => (
                <line key={i} class="lux-mark" x1="60" x2="60" y1={i % 7 ? 6 : 2} y2="11" transform={`rotate(${(i * 360) / marks} 60 60)`} style={{ animationDelay: `${Math.round((i * 900) / marks)}ms` }} />
              ))}
            </g>
          )}
          <g class="lux-orbit">
            <circle cx="60" cy="16" r="2.6" />
          </g>
        </svg>
        <p class="absolute inset-0 flex flex-col items-center justify-center">
          <span aria-hidden="true" class="font-display text-display-s leading-none lining-nums tabular-nums">
            {count}
          </span>
          <span class="sr-only">{days}</span>
          <span class="max-w-[70%] text-label-m leading-tight text-on-surface-variant">{unit}</span>
        </p>
      </div>
      <p class="text-label-l text-pretty">{caption}</p>
    </div>
  );
}

type Period = { days: number; working?: boolean };
/** The return terms on the shop's cognac panel: the days as dials, then the words. */
export function ReturnDials({ within, refund, i18n, children }: { within: Period; refund?: Period; i18n: I18n; children: ComponentChildren }) {
  const { t } = i18n;
  return (
    <section class="lux-stats @container relative isolate flex flex-col gap-4 overflow-clip rounded-[1.25rem] p-4 text-on-surface scheme-dark">
      <h3 class={`${LABEL} text-brand`}>{t('settings.reads')}</h3>
      <div class="grid gap-4 @lg:grid-cols-[18rem_minmax(0,1fr)] @lg:items-center @lg:gap-6">
        <div class={`grid gap-4 ${refund ? 'grid-cols-2' : 'justify-items-center'}`}>
          <Dial {...within} caption={t('settings.dial.ask')} i18n={i18n} />
          {refund && <Dial {...refund} caption={t('settings.dial.refund')} i18n={i18n} />}
        </div>
        <div class="flex flex-col gap-2">{children}</div>
      </div>
    </section>
  );
}

/** The shop's emblem in its turning gilt ring; `fresh` stamps it, with rays of gilt. */
export function Seal({ state, fresh = false }: { state: 'done' | 'moving' | 'waits' | 'wrong'; fresh?: boolean }) {
  const icon = { done: 'check-rounded', waits: 'schedule-outline-rounded', wrong: 'error-outline-rounded' } as const;
  return (
    <span aria-hidden="true" data-moving={state === 'moving' || undefined} class="lux-seal relative grid size-16 shrink-0 place-items-center">
      {fresh && (
        <span class="absolute inset-0">
          {Array.from({ length: 16 }, (_, i) => (
            <i key={i} class="lux-ray" style={{ '--turn': `${i * 22.5}deg` }} />
          ))}
        </span>
      )}
      <span class="lux-portrait-ring absolute inset-0 rounded-full" />
      <span class="absolute inset-0.5 rounded-full bg-surface" />
      <span class={`relative ${fresh ? 'lux-stamp' : 'animate-pop-in'}`}>
        <Emblem id="seal" class="size-10" />
      </span>
      {state !== 'moving' && (
        <span class={`absolute -right-0.5 -bottom-0.5 grid size-6 animate-pop-in place-items-center rounded-full ring-2 ring-surface ${state === 'wrong' ? 'bg-error text-on-error' : 'bg-inverse-surface text-inverse-on-surface'}`}>
          <SvgIcon name={icon[state]} class="size-4" />
        </span>
      )}
    </span>
  );
}
