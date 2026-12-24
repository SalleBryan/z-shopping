// What the lists of products in the console share (AdminProducts.tsx and
// AdminStock.tsx): the card of a product, the departments, a list with nothing
// in it, and how what is on screen is kept in the address.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { Button } from './ui';

/** As many cards at a time as someone looks through. */
export const PAGE = 24;
export const EVERYWHERE = 'every';
export const TAG = 'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-label-m font-medium whitespace-nowrap';
const WIDE = '(min-width: 64rem)';

export const asked = () => new URLSearchParams(location.search);
/** Keeps what is on screen in the address, so a reload or Back finds it again. */
export function remember(set: Record<string, string | null>, how: 'push' | 'replace') {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(set)) v ? url.searchParams.set(k, v) : url.searchParams.delete(k);
  history[how === 'push' ? 'pushState' : 'replaceState'](history.state, '', url);
}

/** Whether a list and the product picked from it fit side by side. */
export function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  useEffect(() => {
    const media = matchMedia(WIDE);
    const change = () => setWide(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  return wide;
}

/** A product in a list; what it says about it is up to the page. */
export function PieceCard({ image, brand, name, open, index, dim = false, onOpen, children }: { image?: string; brand: string; name: string; open: boolean; index: number; dim?: boolean; onOpen: () => void; children: ComponentChildren }) {
  return (
    <li class="animate-rise-in" style={{ animationDelay: `${Math.min(index % PAGE, 8) * 40}ms` }}>
      <button
        type="button"
        data-ripple
        aria-current={open || undefined}
        onClick={onOpen}
        class={`state-layer group grid h-full w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-[1.5rem] border p-3.5 text-left transition-[border-color,background-color] duration-(--duration-effects) ${open ? 'border-on-surface bg-surface-container-low' : 'border-outline-variant/60 bg-surface hover:border-outline'}`}
      >
        <span class="h-20 w-16 overflow-hidden rounded-t-full rounded-b-lg bg-surface-container">
          {image ? <img src={image} alt="" width={64} height={80} loading="lazy" class={`size-full object-cover transition-[scale,filter,opacity] duration-(--duration-spatial) ease-(--ease-spatial) group-hover:scale-108 ${dim ? 'opacity-55 grayscale' : ''}`} /> : <SvgIcon name="add-photo-alternate-outline-rounded" class="m-5 mt-7 size-6 text-on-surface-variant" />}
        </span>
        <span class="flex min-w-0 flex-col gap-1">
          {brand && <span class="truncate text-label-m tracking-[0.18em] text-on-surface-variant uppercase">{brand}</span>}
          <span class="line-clamp-2 text-title-m leading-snug font-medium">{name}</span>
          <span class="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">{children}</span>
        </span>
      </button>
    </li>
  );
}

export const HiddenTag = ({ i18n: { t } }: { i18n: I18n }) => (
  <span class={`${TAG} bg-inverse-surface text-inverse-on-surface`}>
    <SvgIcon name="visibility-off-outline-rounded" class="size-4" />
    {t('products.tag.hidden')}
  </span>
);

/** The departments that have something, to look through one at a time. `at` is nothing while searching. */
export function Departments({ departments, at, onGo, i18n: { t } }: { departments: { id: string; label: string }[]; at?: string; onGo: (id: string) => void; i18n: I18n }) {
  if (departments.length < 2) return null;
  return (
    <div class="scroll-row flex min-w-0 gap-2 overflow-x-auto" role="group" aria-label={t('products.department')}>
      {[{ id: EVERYWHERE, label: t('products.everywhere') }, ...departments].map((d) => (
        <button key={d.id} type="button" data-ripple aria-pressed={d.id === at} onClick={() => (onGo(d.id), haptic(6))} class="state-layer press-morph h-11 shrink-0 rounded-full border border-outline-variant px-4 text-label-l font-medium whitespace-nowrap text-on-surface-variant transition-colors duration-(--duration-effects) aria-pressed:border-on-surface aria-pressed:bg-surface-container-low aria-pressed:text-on-surface">
          {d.label}
        </button>
      ))}
    </div>
  );
}

/** A list with nothing in it: what will be there, and where to look instead. */
export function EmptyShelf({ icon, title, text, action, onAction }: { icon: Parameters<typeof SvgIcon>[0]['name']; title: string; text: string; action?: string; onAction: () => void }) {
  return (
    <section class="lux-banner relative isolate flex animate-rise-in flex-col items-center gap-3 overflow-clip rounded-[1.75rem] px-6 py-9 text-center">
      <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
      <span class="grid h-20 w-16 place-items-center rounded-t-full rounded-b-lg bg-surface text-brand ring-1 ring-brand/40">
        <SvgIcon name={icon} class="size-7" />
      </span>
      <h2 class="font-display text-headline-s">{title}</h2>
      <p class="max-w-prose text-body-m text-on-surface-variant">{text}</p>
      {action && (
        <Button type="button" variant="tonal" class="rounded-full" onClick={onAction}>
          {action}
        </Button>
      )}
    </section>
  );
}
