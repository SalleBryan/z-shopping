// Small Material 3 building blocks shared by the account, checkout and order islands.
import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { backendMode } from '@/lib/backend';
import type { I18n } from '@/lib/i18n';
import { SvgIcon } from './SvgIcon';
import { haptic, LoadingIndicator, Reveal } from './fields';

export { Field, PasswordField, LoadingIndicator, Reveal, haptic } from './fields';

export function Button({
  children,
  variant = 'filled',
  busy = false,
  class: className = '',
  done = false,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class'> & { class?: string; variant?: 'filled' | 'tonal' | 'text' | 'inverse'; busy?: boolean; done?: boolean }) {
  const styles = {
    filled: 'bg-primary text-on-primary',
    tonal: 'bg-secondary-container text-on-secondary-container',
    text: 'text-primary',
    inverse: 'bg-inverse-surface text-inverse-on-surface',
  };
  return (
    <button
      data-ripple
      disabled={busy || done || rest.disabled}
      aria-busy={busy || undefined}
      class={`state-layer press-morph relative inline-flex h-12 items-center justify-center gap-2 overflow-clip px-6 text-label-l font-medium transition-[background-color,border-radius] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) disabled:cursor-default ${busy || done ? 'rounded-[18px]' : ''} ${done ? 'bg-primary text-on-primary' : styles[variant]} ${!busy && !done ? 'disabled:opacity-60' : ''} ${className}`}
      {...rest}
    >
      {/* Label slides away while busy; the indicator or a check takes its place. */}
      <span class={`inline-flex items-center gap-2 transition-[translate,opacity] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${busy || done ? '-translate-y-3 opacity-0' : ''}`}>{children}</span>
      {busy && <LoadingIndicator class="absolute size-7 animate-pop-in" />}
      {done && <SvgIcon name="check-rounded" class="absolute size-7 animate-pop-in" />}
    </button>
  );
}

/** One of several options to pick from, as a card: icon, title, two lines, what it costs. */
export function ChoiceCard({ name, value, checked, onPick, icon, title, detail, note, amount, disabled }: {
  name: string;
  value: string;
  checked: boolean;
  onPick: () => void;
  /** Icon paths. */
  icon?: string;
  title: string;
  detail?: string;
  note?: string;
  amount?: string;
  /** Cannot be picked; `note` says why. */
  disabled?: boolean;
}) {
  return (
    <label class={disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}>
      <input type="radio" name={name} value={value} checked={checked} disabled={disabled} onChange={() => (onPick(), haptic(6))} class="peer sr-only" />
      <span class="state-layer flex h-full items-center gap-x-4 gap-y-1 rounded-2xl border border-outline-variant p-4 transition-[border-color,background-color] duration-(--duration-effects) peer-checked:border-on-surface peer-checked:bg-surface-container-low peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary">
        <span class="grid size-11 shrink-0 place-items-center self-start rounded-full bg-surface-container text-on-surface-variant sm:self-center">
          <SvgIcon body={icon} class="size-5" />
        </span>
        {/* The amount moves under the text on narrow screens, so neither is squeezed. */}
        <span class="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-1 sm:flex-row sm:items-center sm:justify-between">
          <span class="flex min-w-0 flex-col">
            <span class="text-title-m font-medium">{title}</span>
            {detail && <span class="text-body-m text-on-surface-variant">{detail}</span>}
            {note && <span class="text-label-m text-on-surface-variant">{note}</span>}
          </span>
          {amount && <span class="shrink-0 font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{amount}</span>}
        </span>
        <span class="grid size-5 shrink-0 place-items-center rounded-full border-2 border-outline transition-colors" aria-hidden="true">
          {checked && <span class="size-2.5 animate-pop-in rounded-full bg-on-surface" />}
        </span>
      </span>
    </label>
  );
}

/** Segmented control whose pill slides to the chosen option. */
/** `value` can be none of them, while something else decides what is shown. */
export function Segments<T extends string>({ value, options, onChange, label, tone = 'surface' }: { value: T; options: { id: T; label: string; count?: number }[]; onChange: (f: T) => void; label: string; tone?: 'surface' | 'night' }) {
  const refs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});
  const [pill, setPill] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const el = refs.current[value];
    if (!el) return setPill({ left: 0, width: 0 });
    const place = () => setPill({ left: el.offsetLeft, width: el.offsetWidth });
    place();
    // Text changes width when a phone is folded or turned, or its font arrives.
    const watch = new ResizeObserver(place);
    watch.observe(el.parentElement!);
    return () => watch.disconnect();
  }, [value, options.map((o) => `${o.label}${o.count}`).join()]);
  const night = tone === 'night';
  return (
    <div role="radiogroup" aria-label={label} class={`scroll-row relative flex w-fit max-w-full shrink-0 overflow-x-auto rounded-full p-1 ${night ? 'border border-white/12 bg-black/25' : 'bg-surface-container'}`}>
      <span
        aria-hidden="true"
        class={`absolute top-1 bottom-1 rounded-full transition-[left,width] duration-(--duration-spatial) ease-(--ease-spatial-fast) ${night ? 'bg-on-night' : 'bg-inverse-surface'}`}
        style={{ left: `${pill.left}px`, width: `${pill.width}px` }}
      />
      {options.map((o) => (
        <button
          key={o.id}
          ref={(el) => void (refs.current[o.id] = el)}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          onClick={() => (onChange(o.id), haptic(6))}
          class={`relative z-10 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-label-l font-medium whitespace-nowrap transition-colors duration-(--duration-effects) ${
            o.id === value ? (night ? 'text-night' : 'text-inverse-on-surface') : night ? 'text-on-night/70 hover:text-on-night' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {o.label}
          {o.count !== undefined && <span class="text-label-m tabular-nums opacity-70">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'error' | 'success'; children: ComponentChildren }) {
  const styles = {
    info: 'bg-secondary-container text-on-secondary-container',
    error: 'bg-error-container text-on-error-container',
    success: 'bg-tertiary-container text-on-tertiary-container',
  };
  const icon = tone === 'error' ? 'error-outline-rounded' : tone === 'success' ? 'check-circle-rounded' : 'info-outline-rounded';
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} class={`flex animate-rise-in items-start gap-3 rounded-lg p-4 text-body-m ${styles[tone]}`}>
      <SvgIcon name={icon} class="size-5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** Shown only while `astro dev` runs on the local stand-in backend. */
export function LocalPreviewNotice({ i18n, code }: { i18n: I18n; code: string }) {
  if (backendMode !== 'local') return null;
  return (
    <p class="flex w-fit items-center gap-2 rounded-full border border-dashed border-outline px-3 py-1.5 text-label-m text-on-surface-variant">
      <SvgIcon name="science-outline-rounded" class="size-4 shrink-0" />
      {i18n.t('auth.localNotice', { code })}
    </p>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <p class="flex items-center gap-3 p-6 text-body-l text-on-surface-variant" role="status">
      <LoadingIndicator class="size-8 text-primary" />
      {label}
    </p>
  );
}

/** A same-site path from ?next=, or the fallback. Rejects other origins. */
export function nextPath(fallback: string) {
  const next = new URLSearchParams(location.search).get('next');
  return next && next.startsWith('/') && !next.startsWith('//') ? next : fallback;
}

/** The dark price bar from the product page (Idea/1): a label and amount, with an action beside it. */
export function PriceBar({ label, amount, children }: { label: string; amount: string; children?: ComponentChildren }) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-inverse-surface p-3 pl-5 text-inverse-on-surface">
      <span class="flex flex-col">
        <span class="text-label-m opacity-75">{label}</span>
        <span class="font-display text-headline-m whitespace-nowrap lining-nums tabular-nums">{amount}</span>
      </span>
      {children}
    </div>
  );
}

/** Primary action inside a PriceBar: the light pill with an arrow. */
export const priceBarAction =
  'state-layer press-morph inline-flex h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap bg-inverse-primary px-5 text-label-l font-medium text-on-primary-container disabled:opacity-60 sm:flex-none';

/** Round icon badge used in "How to get it" rows and section headings (Idea/2). */
export function IconCircle({ name, body, tone = 'inverse' }: { name?: Parameters<typeof SvgIcon>[0]['name']; body?: string; tone?: 'inverse' | 'sand' }) {
  const styles = tone === 'inverse' ? 'bg-inverse-surface text-inverse-on-surface' : 'bg-sand-raised text-on-sand-raised';
  return (
    <span class={`grid size-10 shrink-0 place-items-center rounded-full ${styles}`}>
      <SvgIcon name={name} body={body} class="size-5" />
    </span>
  );
}

/**
 * Where you are in a flow of short steps; the ones done can be opened again.
 * `free`: any step can be opened, and one is done once it is `ready`. A
 * `locked` one waits for a step before it: pressing it lets the page say why.
 */
export function Steps<T extends string>({ steps, at, label, onGo, free = false }: { steps: { id: T; label: string; ready?: boolean; locked?: boolean }[]; at: T; label: string; onGo: (step: T) => void; free?: boolean }) {
  const now = steps.findIndex((s) => s.id === at);
  return (
    <ol class="grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-2" aria-label={label}>
      {steps.map((s, i) => {
        const state = i === now ? 'now' : free ? (s.locked ? 'next' : s.ready ? 'done' : 'open') : i < now ? 'done' : 'next';
        return (
          <li key={s.id} aria-current={state === 'now' ? 'step' : undefined}>
            <button type="button" disabled={state === 'next' && !s.locked} aria-disabled={s.locked || undefined} onClick={() => onGo(s.id)} class="group flex w-full flex-col gap-2 text-left disabled:cursor-default">
              <span class="h-1 overflow-hidden rounded-full bg-outline-variant/60">{(state === 'now' || state === 'done') && <span class="lux-step block h-full rounded-full bg-on-surface" />}</span>
              <span class={`flex items-center gap-1.5 text-label-m uppercase ${free ? 'tracking-[0.14em] max-sm:gap-1 max-sm:tracking-[0.04em]' : 'tracking-[0.14em]'} ${state === 'next' ? 'text-on-surface-variant/60' : state === 'open' ? 'text-on-surface-variant' : 'text-on-surface'}`}>
                {state === 'done' && <SvgIcon name="check-rounded" class={`size-4 shrink-0 ${free ? (steps.length > 4 ? 'max-sm:hidden' : 'max-[22.5rem]:hidden') : ''}`} />}
                <span class="truncate group-enabled:group-not-aria-disabled:group-hover:underline">{s.label}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function StepBack({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" data-ripple onClick={onClick} class="state-layer press-morph inline-flex h-12 items-center gap-1.5 rounded-full pr-5 pl-3 text-label-l font-medium text-on-surface-variant">
      <SvgIcon name="arrow-back-rounded" class="size-5" />
      {label}
    </button>
  );
}

/** Submits the step's form, which moves on once it is right. */
export function StepNext({ label }: { label: string }) {
  return (
    <button type="submit" data-ripple class="state-layer press-morph group inline-flex h-14 items-center gap-2 rounded-full bg-inverse-surface px-7 text-label-l font-medium tracking-[0.16em] text-inverse-on-surface uppercase">
      {label}
      <SvgIcon name="arrow-forward-rounded" class="size-5 transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-hover:translate-x-1" />
    </button>
  );
}

/** How many: one less, the number, one more. With `onType` the number can be typed too, or left empty. */
export function QuantityStepper({ value, min = 1, max, onChange, onType, label, less, more, disabled = false, size = 'm' }: { value: number | undefined; min?: number; max: number; onChange: (value: number) => void; onType?: (value: number | undefined) => void; label: string; less: string; more: string; disabled?: boolean; size?: 'm' | 'l' }) {
  const now = value ?? 0;
  const button = `state-layer press-morph grid ${size === 'l' ? 'size-12' : 'size-10'} place-items-center rounded-full disabled:opacity-40`;
  const step = (to: number) => (onChange(to), haptic(6));
  return (
    <div class={`flex shrink-0 items-center rounded-full border border-outline-variant ${size === 'l' ? 'h-14' : 'h-10'} ${onType ? 'justify-between transition-colors duration-(--duration-effects) focus-within:border-on-surface' : ''}`} role="group" aria-label={label}>
      <button type="button" data-ripple aria-label={less} disabled={disabled || value === undefined || now <= min} onClick={() => step(now - 1)} class={button}>
        <SvgIcon name="remove-rounded" class="size-5" />
      </button>
      {onType ? (
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          aria-label={label}
          placeholder="–"
          disabled={disabled}
          value={value ?? ''}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => {
            const digits = e.currentTarget.value.replace(/\D/g, '');
            const typed = digits ? Math.min(max, Number(digits)) : undefined;
            // What is not a number does not appear at all.
            e.currentTarget.value = String(typed ?? '');
            onType(typed);
          }}
          class="h-full w-0 min-w-9 flex-1 bg-transparent text-center text-title-m tabular-nums outline-none placeholder:text-on-surface-variant"
        />
      ) : (
        <output key={value} class={`w-6 animate-pop-in text-center tabular-nums ${size === 'l' ? 'text-title-m' : 'text-label-l'}`} aria-live="polite">
          {value}
        </output>
      )}
      <button type="button" data-ripple aria-label={more} disabled={disabled || now >= max} onClick={() => step(now + 1)} class={button}>
        <SvgIcon name="add-rounded" class="size-5" />
      </button>
    </div>
  );
}

/** One of a few short options, such as a size; struck through when it is out. `pickable`: also then, to ask for it. */
export function Chip({ name, value, label, checked, out = false, pickable = false, outLabel, onPick }: { name: string; value: string; label: string; checked: boolean; out?: boolean; pickable?: boolean; outLabel?: string; onPick: () => void }) {
  return (
    <label class={out && !pickable ? 'cursor-not-allowed' : 'cursor-pointer'}>
      <input type="radio" name={name} value={value} checked={checked} disabled={out && !pickable} aria-label={out ? outLabel : label} onChange={() => (onPick(), haptic(6))} class="peer sr-only" />
      <span class={`${out && pickable ? 'border-dashed line-through decoration-current/55 not-peer-checked:text-on-surface-variant' : ''} state-layer press-morph grid h-11 min-w-13 place-items-center rounded-full border border-outline-variant px-4 text-label-l font-medium text-on-surface transition-[background-color,color,border-color] duration-(--duration-effects) ease-(--ease-effects) hover:border-outline peer-checked:border-inverse-surface peer-checked:bg-inverse-surface peer-checked:text-inverse-on-surface peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary peer-disabled:border-dashed peer-disabled:text-on-surface-variant/55 peer-disabled:line-through`}>
        {label}
      </span>
    </label>
  );
}

/** A page with nothing to do on it: why, and where to go instead. */
export function EmptyPage({ icon, title, text, inside = false, children }: { icon: Parameters<typeof SvgIcon>[0]['name']; title: string; text: string; /** In a page that has its own title. */ inside?: boolean; children: ComponentChildren }) {
  const Title = inside ? 'h2' : 'h1';
  return (
    <section class="mx-auto mt-4 flex max-w-xl animate-rise-in flex-col items-center gap-4 rounded-[1.75rem] border border-outline-variant/60 px-6 py-12 text-center">
      <span class="grid size-16 place-items-center rounded-full bg-surface-container text-on-surface-variant">
        <SvgIcon name={icon} class="size-8" />
      </span>
      <Title class="max-w-full font-display text-headline-m break-words">{title}</Title>
      <p class="text-body-l text-on-surface-variant">{text}</p>
      <div class="flex flex-wrap justify-center gap-3 pt-2">{children}</div>
    </section>
  );
}

export function EmptyPageLink({ href, main = false, children }: { href: string; main?: boolean; children: ComponentChildren }) {
  return (
    <a href={href} data-ripple class={`state-layer press-morph inline-flex h-12 items-center gap-2 px-6 text-label-l font-medium tracking-[0.16em] uppercase ${main ? 'bg-inverse-surface text-inverse-on-surface' : 'border border-outline-variant'}`}>
      {children}
    </a>
  );
}

/** A button that briefly turns into a tick after it has done its job. */
export function useDone(ms = 1800): [boolean, () => void] {
  const [done, setDone] = useState(false);
  return [
    done,
    () => {
      setDone(true);
      window.setTimeout(() => setDone(false), ms);
    },
  ];
}

export function ToolButton({ icon, label, doneLabel, onClick }: { icon: Parameters<typeof SvgIcon>[0]['name']; label: string; doneLabel?: string; onClick: () => Promise<void> | void }) {
  const [done, flash] = useDone();
  const shown = done && doneLabel ? doneLabel : label;
  return (
    <button
      type="button"
      data-ripple
      aria-label={shown}
      data-tooltip={shown}
      class="state-layer press-morph grid size-10 place-items-center rounded-full border border-outline-variant text-on-surface transition-[border-color,translate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:-translate-y-0.5 hover:border-outline"
      onClick={async () => {
        await onClick();
        if (doneLabel) (flash(), haptic(8));
      }}
    >
      <SvgIcon key={String(done)} name={done ? 'check-rounded' : icon} class="size-5 animate-pop-in" />
    </button>
  );
}

/** What was typed is lost with the page: while there is some, the browser asks before leaving. */
export function useUnsaved(some: boolean) {
  useEffect(() => {
    if (!some) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [some]);
}

/** Something that cannot be undone: a quiet button that first asks, with what else is needed to do it. */
export function AskFirst({ label, question, keep, yes, busy, disabled, onYes, children }: { label: string; question: string; keep: string; yes: string; busy?: boolean; disabled?: boolean; onYes: () => void; children?: ComponentChildren }) {
  const [asking, setAsking] = useState(false);
  return (
    <div>
      <Reveal open={!asking}>
        <button type="button" data-ripple disabled={disabled} onClick={() => setAsking(true)} class="state-layer press-morph -ml-3 inline-flex h-10 items-center rounded-full px-3 text-label-l font-medium underline underline-offset-4 disabled:opacity-60">
          {label}
        </button>
      </Reveal>
      <Reveal open={asking}>
        <div class="flex flex-col gap-3">
          <p class="text-body-m font-medium">{question}</p>
          {children}
          <span class="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="text" onClick={() => setAsking(false)}>
              {keep}
            </Button>
            <Button type="button" variant="inverse" busy={busy} onClick={onYes}>
              {yes}
            </Button>
          </span>
        </div>
      </Reveal>
    </div>
  );
}

/** Counts up to a number, easing out; straight there for reduced motion. */
export function useCountUp(target: number) {
  const [value, setValue] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void setValue(target);
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 900);
      const v = Math.round(origin + (target - origin) * (1 - Math.pow(1 - p, 3)));
      from.current = v;
      setValue(v);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}
