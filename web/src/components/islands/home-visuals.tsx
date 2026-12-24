// The home page drawn small beside its settings: its opening, whose parts are
// tapped to change them, and the whole page with its sections, which glide to
// their new places when they are moved.
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { SectionId } from '@/lib/home';
import type { I18n } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { haptic } from './fields';
import type { Item } from './home-pickers';
import { Emblem, Stage } from './stage';
import { SvgIcon } from './SvgIcon';

/** The Material 3 Expressive default spatial spring, for what the browser animates by itself. */
const SPRING = { duration: 500, easing: 'cubic-bezier(0.38, 1.21, 0.22, 1)' };

/**
 * Has what is marked `data-glide` slide to its new place. Call the second one
 * just before a change, to remember where everything was.
 */
export function useGlide<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const was = useRef<Map<string, number> | undefined>(undefined);
  const each = () => [...(ref.current?.querySelectorAll<HTMLElement>('[data-glide]') ?? [])];
  useLayoutEffect(() => {
    const before = was.current;
    was.current = undefined;
    if (!before || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const el of each()) {
      const by = (before.get(el.dataset.glide!) ?? el.offsetTop) - el.offsetTop;
      if (by) el.animate([{ translate: `0 ${by}px` }, { translate: '0 0' }], SPRING);
    }
  });
  return [ref, () => void (was.current = new Map(each().map((el) => [el.dataset.glide!, el.offsetTop])))] as const;
}

export type Part = 'cover' | 'first' | 'second' | 'spotlight';
export const FOCUS = { top: 'object-top', center: 'object-center', bottom: 'object-bottom' };

function Tappable({ part, at, label, class: className, onGo, children }: { part: Part; at: Part; label: string; class: string; onGo: (part: Part) => void; children: ComponentChildren }) {
  const on = part === at;
  return (
    <button
      type="button"
      data-ripple
      data-part={part}
      aria-pressed={on}
      aria-label={label}
      onClick={() => (onGo(part), haptic(6))}
      class={`state-layer press-morph group relative isolate min-w-0 overflow-hidden rounded-[1.25rem] text-left ring-offset-2 ring-offset-surface-container-low transition-shadow duration-(--duration-effects) ${on ? 'ring-2 ring-on-surface' : ''} ${className}`}
    >
      {children}
      <span class={`absolute top-2 right-2 grid size-8 place-items-center rounded-full transition-[scale,background-color,color] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${on ? 'scale-110 bg-inverse-surface text-inverse-on-surface' : 'bg-surface/85 text-on-surface group-hover:scale-110'}`}>
        <SvgIcon name="edit-outline-rounded" class="size-4" />
      </span>
    </button>
  );
}

const SHADE = 'absolute inset-0 -z-10 bg-[linear-gradient(to_top,color-mix(in_srgb,var(--night)_85%,transparent),transparent_75%)]';
const Picture = ({ url, class: className = '' }: { url?: string; class?: string }) =>
  url ? <img key={url} src={url} alt="" class={`absolute inset-0 -z-10 size-full animate-fade-in object-cover ${className}`} /> : <span class="absolute inset-0 -z-10 animate-pulse bg-surface-container-highest" />;

/** The top of the home page. */
export function HomeOpening({ at, onGo, language, cover, tiles, spotlight, i18n: { t } }: {
  at: Part;
  onGo: (part: Part) => void;
  language?: string;
  cover: { url?: string; focus: keyof typeof FOCUS; eyebrow: string; title: string; text: string };
  tiles: { url?: string; label: string }[];
  spotlight?: Item;
  i18n: I18n;
}) {
  return (
    <Stage label={t('settings.sees')} detail={language}>
      <div class="grid grid-cols-2 gap-2.5 @2xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.72fr)_minmax(0,0.72fr)]">
        <Tappable part="cover" at={at} label={t('settings.home.part.cover')} onGo={onGo} class="col-span-2 aspect-[16/11] bg-night text-on-night @2xl:col-span-1 @2xl:row-span-2 @2xl:aspect-auto @2xl:min-h-80">
          <Picture url={cover.url} class={`lux-hero-photo transition-[object-position] duration-(--duration-spatial) ease-(--ease-spatial) ${FOCUS[cover.focus]}`} />
          <span class={SHADE} />
          <span key={language} class="absolute inset-x-0 bottom-0 flex animate-rise-in flex-col gap-1.5 p-4 sm:p-5">
            <span class="flex items-center gap-2 text-label-m tracking-[0.24em] uppercase">
              <span class="h-px w-6 shrink-0 bg-current opacity-70" />
              <span class="truncate">{cover.eyebrow}</span>
            </span>
            <span class="font-display text-headline-m leading-[1.05] text-balance wrap-anywhere">{cover.title}</span>
            <span class="line-clamp-2 text-body-m opacity-80">{cover.text}</span>
          </span>
        </Tappable>
        {tiles.map((x, i) => (
          <Tappable key={i} part={i ? 'second' : 'first'} at={at} label={t(`settings.home.part.${i ? 'second' : 'first'}`)} onGo={onGo} class="aspect-[5/4] bg-night text-on-night @2xl:aspect-auto @2xl:min-h-40">
            <Picture url={x.url} />
            <span class={SHADE} />
            <span class="absolute inset-x-0 bottom-0 truncate p-3 font-display text-title-l">{x.label}</span>
          </Tappable>
        ))}
        <Tappable part="spotlight" at={at} label={t('settings.home.part.spotlight')} onGo={onGo} class="lux-stats col-span-2 grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3 p-2 text-on-night @2xl:min-h-36">
          <span class="relative isolate block h-full min-h-24 overflow-hidden rounded-xl bg-white">
            {spotlight ? <Picture url={spotlight.image} /> : <SvgIcon name="image-outline-rounded" class="absolute inset-0 m-auto size-7 text-night/50" />}
          </span>
          <span key={spotlight?.id} class="flex min-w-0 animate-rise-in flex-col gap-1 pr-10">
            <span class="text-label-m tracking-[0.2em] text-(--chart-1) uppercase">{t('home.spotlight')}</span>
            <span class="line-clamp-2 font-display text-title-l leading-tight">{spotlight?.name ?? t('settings.home.noSpotlight')}</span>
          </span>
        </Tappable>
      </div>
    </Stage>
  );
}

const Line = ({ class: className }: { class: string }) => <span class={`block h-1 rounded-full bg-current opacity-25 ${className}`} />;
const Thumb = ({ item, class: className }: { item?: Item; class: string }) => (
  <span class={`relative isolate block min-w-0 overflow-hidden bg-surface-container-high ${className}`}>{item?.image && <img src={item.image} alt="" loading="lazy" class="size-full object-cover" />}</span>
);

/** The first products of a section, or their empty places when it has none on sale. */
const some = (list: Item[], count: number): (Item | undefined)[] => (list.length ? list.slice(0, count) : Array.from({ length: count }, () => undefined));

/** The whole page as customers scroll through it; `open` is the section being changed. */
export function PageMap({ sections, open, cover, tiles, pieces, i18n: { t } }: {
  sections: SectionId[];
  open?: SectionId;
  cover?: string;
  tiles: (string | undefined)[];
  pieces: Record<'departments' | 'featured' | 'editorial' | 'showcase', Item[]>;
  i18n: I18n;
}) {
  const drawn: Record<SectionId, () => ComponentChildren> = {
    departments: () => (
      <span class="flex justify-between gap-1.5">
        {some(pieces.departments, 5).map((x, i) => (
          <Thumb key={x?.id ?? i} item={x} class="aspect-square w-full max-w-9 rounded-full" />
        ))}
      </span>
    ),
    featured: () => (
      <span class="flex flex-col gap-1.5 rounded-lg bg-secondary-container p-2 text-on-secondary-container">
        <Line class="w-1/3" />
        <span class="grid grid-cols-4 gap-1">
          {some(pieces.featured, 4).map((x, i) => (
            <Thumb key={x?.id ?? i} item={x} class="aspect-[4/5] rounded-md" />
          ))}
        </span>
      </span>
    ),
    brands: () => (
      <span class="flex items-center justify-between gap-2 rounded-lg bg-night px-2.5 py-3 text-on-night">
        {[0, 1, 2, 3].map((i) => (
          <Line key={i} class="w-full opacity-60!" />
        ))}
      </span>
    ),
    editorial: () => (
      <span class="flex flex-col gap-1.5">
        <Line class="w-2/5" />
        <span class="grid grid-cols-3 gap-1.5">
          {some(pieces.editorial, 3).map((x, i) => (
            <Thumb key={x?.id ?? i} item={x} class="aspect-[3/4] rounded-t-full rounded-b-md" />
          ))}
        </span>
      </span>
    ),
    showcase: () => (
      <span class="lux-banner grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] items-center gap-2 overflow-clip rounded-lg p-2">
        <span class="flex flex-col gap-1">
          <Line class="w-full" />
          <Line class="w-2/3" />
        </span>
        <span class="grid grid-cols-3 gap-1">
          {some(pieces.showcase, 3).map((x, i) => (
            <Thumb key={x?.id ?? i} item={x} class="aspect-[4/5] rounded-md" />
          ))}
        </span>
      </span>
    ),
  };
  return (
    <Stage label={t('settings.home.map')}>
      <div aria-hidden="true" class="mx-auto flex w-full max-w-60 flex-col gap-3 overflow-clip rounded-2xl bg-surface p-3 text-on-surface shadow-[0_18px_36px_-20px_rgb(0_0_0/0.55)] ring-1 ring-brand/30">
        <span class="flex items-center gap-1.5">
          <Emblem id="map" class="size-5" />
          <span class="truncate font-display text-label-l tracking-[0.18em]">{shop.wordmark ?? shop.name}</span>
        </span>
        <span class="grid h-20 grid-cols-[1.6fr_1fr] grid-rows-2 gap-1 text-on-night">
          <span class="relative isolate row-span-2 overflow-hidden rounded-lg">
            <Picture url={cover} />
            <span class={SHADE} />
            <span class="absolute inset-x-2 bottom-2 flex flex-col gap-1">
              <Line class="w-1/3 opacity-70!" />
              <Line class="w-3/4 opacity-90!" />
            </span>
          </span>
          {tiles.map((url, i) => (
            <span key={i} class="relative isolate overflow-hidden rounded-lg">
              <Picture url={url} />
            </span>
          ))}
        </span>
        {sections.map((id) => (
          <span key={id} data-glide={`map-${id}`} class={`block animate-fade-in rounded-lg ring-offset-4 ring-offset-surface transition-shadow duration-(--duration-effects) ${open === id ? 'ring-2 ring-brand' : ''}`}>
            {drawn[id]()}
          </span>
        ))}
        <span class="-mx-3 -mb-3 block h-6 bg-inverse-surface" />
      </div>
    </Stage>
  );
}
