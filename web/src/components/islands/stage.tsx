// What the pictures of the management pages stand on: the warm stage with its
// label, its place beside what is being changed, a door that opens, and the shop's emblem.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { emblemSvg } from '@/lib/logo';
import { SvgIcon } from './SvgIcon';

export const LABEL = 'text-label-m tracking-[0.2em] uppercase';

/** The shop's emblem; `id` keeps the colours of two on one page apart. */
export const Emblem = ({ id, class: className }: { id: string; class: string }) => <span class={`block shrink-0 ${className}`} dangerouslySetInnerHTML={{ __html: emblemSvg(id, 'size-full') }} />;

/** One arched door: light comes through when it is open. */
export const Door = ({ open, icon, class: className = '' }: { open: boolean; icon?: string; class?: string }) => (
  <span aria-hidden="true" data-open={open || undefined} class={`lux-door ${className}`}>
    <span class="lux-door-light">{icon && <SvgIcon body={icon} class="size-1/2" />}</span>
    <span class="lux-door-leaf" />
  </span>
);

/** True from the first time the element is on screen, so that nothing moves before it is looked at. */
export function useSeen() {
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
export function Stage({ label, detail, children }: { label: string; detail?: string; children: ComponentChildren }) {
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
