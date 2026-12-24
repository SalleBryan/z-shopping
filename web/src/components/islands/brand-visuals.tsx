// The shop's look, drawn beside what is being chosen and following every
// change (AdminBrand.tsx): its name where customers read it, its emblem at
// the sizes it is seen in, and a small shop in the colours drawn from one.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { inlineEmblem } from '@/lib/logo';
import { Stage } from './stage';
import { SvgIcon } from './SvgIcon';
import { Segments } from './ui';

/** An emblem from its drawing; `id` keeps the colours of two on one page apart. */
export const Drawn = ({ svg, id, class: className }: { svg: string; id: string; class: string }) => <span aria-hidden="true" class={`block shrink-0 ${className}`} dangerouslySetInnerHTML={{ __html: inlineEmblem(svg, id, 'size-full') }} />;

const CARD = 'overflow-clip rounded-xl bg-surface shadow-[0_18px_36px_-20px_rgb(0_0_0/0.55)] ring-1 ring-brand/30';
const Bars = () => (
  <span aria-hidden="true" class="flex shrink-0 gap-1.5 text-on-surface-variant">
    <SvgIcon name="search-rounded" class="size-4.5" />
    <SvgIcon name="local-mall-outline-rounded" class="size-4.5" />
  </span>
);

/** The word beside the emblem, whose letters settle one after another when it changes. */
const Wordmark = ({ word, class: className }: { word: string; class: string }) => (
  <span key={word} class={`block truncate font-display ${className}`}>
    {[...word].map((c, i) => (
      <span key={i} class="lux-letter" style={{ '--d': i }}>
        {c}
      </span>
    ))}
  </span>
);

/** The name in a browser's tab, at the head of the shop and in a message on a phone. */
export function NameSign({ name, word, svg, i18n: { t } }: { name: string; word: string; svg: string; i18n: I18n }) {
  return (
    <Stage label={t('settings.sees')}>
      <div class="mx-auto flex w-full max-w-sm flex-col gap-3">
        <div class={CARD}>
          <p class="flex bg-surface-container-high px-2 pt-2">
            <span class="flex max-w-[80%] min-w-0 items-center gap-2 rounded-t-xl bg-surface px-3 py-2 text-label-m">
              <Drawn svg={svg} id="tab" class="size-4" />
              <span class="truncate">{name}</span>
            </span>
          </p>
          <div class="flex items-center justify-between gap-3 px-3 py-3.5">
            <p class="flex min-w-0 items-center gap-2 text-brand">
              <Drawn svg={svg} id="sign" class="size-9" />
              <Wordmark word={word} class="min-w-0 text-title-m tracking-[0.2em]" />
            </p>
            <Bars />
          </div>
        </div>
        <p class="max-w-[88%] rounded-2xl rounded-bl-md bg-surface px-4 py-3 text-body-m wrap-anywhere shadow-[0_10px_24px_-16px_rgb(0_0_0/0.55)]">{t('settings.brand.message', { name })}</p>
      </div>
    </Stage>
  );
}

/** The emblem in its turning gilt ring, struck again when it changes, then as small as it gets. */
export function EmblemStage({ svg, i18n: { t } }: { svg: string; i18n: I18n }) {
  const spots = [
    { id: 'light', class: 'bg-white' },
    { id: 'dark', class: 'bg-[#14110e]' },
  ];
  return (
    <Stage label={t('settings.brand.preview')}>
      <div class="flex flex-col items-center gap-4 pt-1 pb-1">
        <div class="lux-seal relative grid size-40 place-items-center">
          <span aria-hidden="true" class="lux-portrait-ring absolute inset-0 rounded-full" />
          <span class="absolute inset-1 rounded-full bg-surface" />
          <span key={svg} class="lux-stamp relative">
            <Drawn svg={svg} id="large" class="size-26" />
          </span>
        </div>
        <ul class="grid w-full max-w-xs grid-cols-2 gap-2.5">
          {spots.map((s) => (
            <li key={s.id} class="flex flex-col items-center gap-1.5">
              <span class={`flex w-full items-center justify-center gap-3 rounded-xl py-3 ring-1 ring-on-surface/10 ${s.class}`}>
                <Drawn svg={svg} id={`${s.id}-m`} class="size-9" />
                <Drawn svg={svg} id={`${s.id}-s`} class="size-4" />
              </span>
              <span class="text-label-m text-on-surface-variant">{t(`settings.brand.on.${s.id}`)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Stage>
  );
}

/** What the little shop is made of; its colours come from around it. */
function LittleShop({ svg, id, word, photo, i18n: { t } }: { svg: string; id: string; word: string; photo?: string; i18n: I18n }) {
  return (
    <div class="flex flex-col gap-3 bg-surface p-3 text-on-surface">
      <p class="flex items-center justify-between gap-3">
        <span class="flex min-w-0 items-center gap-2 text-brand">
          <Drawn svg={svg} id={`${id}-look`} class="size-7" />
          <span class="truncate font-display text-title-s tracking-[0.2em]">{word}</span>
        </span>
        <Bars />
      </p>
      <div class="grid grid-cols-[minmax(0,1fr)_5.5rem] overflow-clip rounded-2xl bg-sand text-on-sand">
        <span class="flex flex-col items-start gap-1.5 p-3">
          <span class="font-display text-title-l leading-tight">{t('settings.brand.sample.title')}</span>
          <span class="mt-1 rounded-full bg-inverse-surface px-3.5 py-1.5 text-label-m font-medium text-inverse-on-surface">{t('settings.brand.sample.discover')}</span>
        </span>
        {photo ? <img src={photo} alt="" class="h-full min-h-24 w-full object-cover" /> : <span class="bg-sand-raised" />}
      </div>
      <p class="flex flex-wrap items-center gap-2 text-label-m font-medium">
        <span class="rounded-full bg-primary px-3.5 py-2 text-on-primary">{t('settings.brand.sample.buy')}</span>
        <span class="rounded-full bg-secondary-container px-3 py-2 text-on-secondary-container">{t('settings.brand.sample.size')}</span>
        <span class="rounded-full border border-outline-variant px-3 py-2">{t('settings.brand.sample.other')}</span>
      </p>
      <span class="lux-stats relative isolate flex h-16 items-end gap-2 overflow-clip rounded-2xl p-3 scheme-dark">
        {[38, 62, 46, 80, 58, 96, 72].map((h, i) => (
          <i key={i} class="flex-1 rounded-t-sm bg-brand" style={{ height: `${h}%`, opacity: 0.45 + i * 0.09 }} />
        ))}
      </span>
    </div>
  );
}

/** One wash of the new colours over the old ones takes this long, with some to spare (global.css). */
const WASH_MS = 900;

/** The little shop in light and in dark. A colour chosen at once washes over the one before; one being dragged is just followed. */
export function LookStage({ look, seed, wash, extra, ...shop }: { look: Record<string, string>; seed: string; wash: boolean; extra?: ComponentChildren; svg: string; word: string; photo?: string; i18n: I18n }) {
  const { t } = shop.i18n;
  const [mode, setMode] = useState<'light' | 'dark'>(() => (matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light') || document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const last = useRef({ look, seed, svg: shop.svg });
  const [under, setUnder] = useState<typeof last.current>();
  useEffect(() => {
    const before = last.current;
    last.current = { look, seed, svg: shop.svg };
    if (before.seed === seed || !wash) return setUnder(undefined);
    setUnder(before);
    const timer = window.setTimeout(() => setUnder(undefined), WASH_MS);
    return () => window.clearTimeout(timer);
  }, [seed]);
  // Another emblem is no other colour.
  useEffect(() => void (last.current.svg = shop.svg), [shop.svg]);
  const scheme = mode === 'dark' ? 'scheme-dark' : 'scheme-light';
  return (
    <Stage label={t('settings.sees')}>
      <Segments label={t('settings.brand.modes')} value={mode} onChange={setMode} options={(['light', 'dark'] as const).map((id) => ({ id, label: t(`theme.${id}`) }))} />
      <div class={`${CARD} relative mx-auto w-full max-w-sm`}>
        {under && (
          <div aria-hidden="true" class={`absolute inset-0 ${scheme}`} style={under.look}>
            <LittleShop {...shop} svg={under.svg} id="under" />
          </div>
        )}
        <div key={wash ? seed : 'drag'} class={`relative ${scheme} ${under ? 'lux-wash' : ''}`} style={look}>
          <LittleShop {...shop} id="over" />
        </div>
      </div>
      {extra}
    </Stage>
  );
}
