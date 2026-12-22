// Small Material 3 building blocks shared by the account, checkout and order islands.
import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { backendMode } from '@/lib/backend';
import type { I18n } from '@/lib/i18n';
import { SvgIcon } from './SvgIcon';
import { LoadingIndicator } from './fields';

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
        <span class="font-display text-headline-m whitespace-nowrap tabular-nums">{amount}</span>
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
