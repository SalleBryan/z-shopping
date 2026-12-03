// Small Material 3 building blocks shared by the account, checkout and order islands.
import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { backendMode } from '@/lib/backend';
import type { Address } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { settings } from '@/lib/site-data';
import { SvgIcon } from './SvgIcon';
import type { IconName } from '@/lib/icons';

type InputProps = {
  id?: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  hint?: string;
  error?: string;
  /** Leading icon inside the field (Login inspiration). */
  icon?: IconName;
  type?: 'text' | 'email' | 'password' | 'tel';
  autoComplete?: string;
  inputMode?: 'numeric' | 'text' | 'email' | 'tel';
  pattern?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
};

/** Outlined text field with its label above and an optional hint or error below. */
export function Field({ label, value, onInput, hint, error, id, icon, ...rest }: InputProps) {
  const fieldId = id ?? `f-${label.replace(/\W+/g, '-').toLowerCase()}`;
  const help = error ?? hint;
  return (
    <div class="flex flex-col gap-1.5">
      <label for={fieldId} class="text-label-l font-medium text-on-surface-variant">
        {label}
      </label>
      <span class="relative">
      {icon && (
        <span class="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-on-surface-variant">
          <SvgIcon name={icon} class="size-5" />
        </span>
      )}
      <input
        id={fieldId}
        value={value}
        onInput={(e) => onInput((e.target as HTMLInputElement).value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={help ? `${fieldId}-help` : undefined}
        class={`h-14 w-full rounded-md border border-outline bg-transparent px-4 text-body-l text-on-surface outline-none transition-[border-color,box-shadow] duration-(--duration-effects) placeholder:text-on-surface-variant/70 focus:border-primary focus:shadow-[inset_0_0_0_1px_var(--md-primary)] aria-invalid:border-error ${icon ? 'pl-12' : ''}`}
        {...(rest as Record<string, unknown>)}
      />
      </span>
      {help && (
        <p id={`${fieldId}-help`} class={`text-body-s ${error ? 'text-error' : 'text-on-surface-variant'}`}>
          {help}
        </p>
      )}
    </div>
  );
}

/** Password field with a show/hide toggle. */
export function PasswordField(props: InputProps & { i18n: I18n }) {
  const [shown, setShown] = useState(false);
  const { i18n, ...rest } = props;
  return (
    <div class="relative">
      <Field {...rest} type={shown ? 'text' : 'password'} />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={i18n.t(shown ? 'auth.hidePassword' : 'auth.showPassword')}
        aria-pressed={shown}
        class="state-layer absolute top-[1.85rem] right-1 grid size-12 place-items-center rounded-full text-on-surface-variant"
      >
        <SvgIcon name={shown ? 'visibility-off-outline-rounded' : 'visibility-outline-rounded'} />
      </button>
    </div>
  );
}

export function Button({
  children,
  variant = 'filled',
  busy = false,
  class: className = '',
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'class'> & { class?: string; variant?: 'filled' | 'tonal' | 'text' | 'inverse'; busy?: boolean }) {
  const styles = {
    filled: 'bg-primary text-on-primary',
    tonal: 'bg-secondary-container text-on-secondary-container',
    text: 'text-primary',
    inverse: 'bg-inverse-surface text-inverse-on-surface',
  };
  return (
    <button
      data-ripple
      disabled={busy || rest.disabled}
      aria-busy={busy || undefined}
      class={`state-layer press-morph inline-flex h-12 items-center justify-center gap-2 px-6 text-label-l font-medium disabled:opacity-60 ${styles[variant]} ${className}`}
      {...rest}
    >
      {busy && <span class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />}
      {children}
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
    <p role={tone === 'error' ? 'alert' : 'status'} class={`flex items-start gap-3 rounded-lg p-4 text-body-m ${styles[tone]}`}>
      <SvgIcon name={icon} class="size-5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** Shown only while `astro dev` runs on the local stand-in backend. */
export function LocalPreviewNotice({ i18n, code }: { i18n: I18n; code: string }) {
  if (backendMode !== 'local') return null;
  return (
    <p class="flex items-start gap-3 rounded-lg border border-dashed border-outline p-3 text-body-s text-on-surface-variant">
      <SvgIcon name="science-outline-rounded" class="size-5 shrink-0" />
      {i18n.t('auth.localNotice', { code })}
    </p>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <p class="flex items-center gap-3 p-6 text-body-l text-on-surface-variant" role="status">
      <span class="size-5 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-hidden="true" />
      {label}
    </p>
  );
}

export const emptyAddress = (name = ''): Address => ({ name, line1: '', line2: '', city: '', postalCode: '', country: settings.shipToCountries[0]!, phone: '' });

/** Address inputs; country choices come from settings.shipToCountries, named in the page's language. */
export function AddressFields({ i18n, value, onChange, errors = {} }: { i18n: I18n; value: Address; onChange: (a: Address) => void; errors?: Partial<Record<keyof Address, string>> }) {
  const { t, country } = i18n;
  const set = (k: keyof Address) => (v: string) => onChange({ ...value, [k]: v });
  return (
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="sm:col-span-2">
        <Field id="addr-name" label={t('address.name')} value={value.name} onInput={set('name')} autoComplete="name" required error={errors.name} />
      </div>
      <div class="sm:col-span-2">
        <Field id="addr-line1" label={t('address.line1')} value={value.line1} onInput={set('line1')} autoComplete="address-line1" required error={errors.line1} />
      </div>
      <div class="sm:col-span-2">
        <Field id="addr-line2" label={t('address.line2')} value={value.line2 ?? ''} onInput={set('line2')} autoComplete="address-line2" />
      </div>
      <Field id="addr-postal" label={t('address.postalCode')} value={value.postalCode} onInput={set('postalCode')} autoComplete="postal-code" required error={errors.postalCode} />
      <Field id="addr-city" label={t('address.city')} value={value.city} onInput={set('city')} autoComplete="address-level2" required error={errors.city} />
      <div class="flex flex-col gap-1.5">
        <label for="addr-country" class="text-label-l font-medium text-on-surface-variant">
          {t('address.country')}
        </label>
        <select
          id="addr-country"
          value={value.country}
          onChange={(e) => set('country')((e.target as HTMLSelectElement).value)}
          autoComplete="country"
          class="h-14 w-full rounded-md border border-outline bg-surface px-4 text-body-l text-on-surface outline-none focus:border-primary"
        >
          {settings.shipToCountries
            .map((code) => ({ code, name: country(code) }))
            .sort((a, b) => a.name.localeCompare(b.name, i18n.intl))
            .map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
        </select>
      </div>
      <Field id="addr-phone" label={t('address.phone')} value={value.phone ?? ''} onInput={set('phone')} autoComplete="tel" type="tel" />
    </div>
  );
}

/** Errors that still apply after an edit: a field's error clears once it is filled. */
export const remainingErrors = (errors: Partial<Record<keyof Address, string>>, a: Address) =>
  Object.fromEntries(Object.entries(errors).filter(([k]) => !String(a[k as keyof Address] ?? '').trim())) as Partial<Record<keyof Address, string>>;

export function missingAddressFields(a: Address, i18n: I18n) {
  const errors: Partial<Record<keyof Address, string>> = {};
  for (const k of ['name', 'line1', 'city', 'postalCode'] as const) if (!a[k].trim()) errors[k] = i18n.t('checkout.required');
  return errors;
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
        <span class="font-display text-headline-m">{amount}</span>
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
