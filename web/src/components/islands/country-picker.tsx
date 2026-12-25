import { useMemo } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { COUNTRIES, currencyFor, ownCurrency } from '@/lib/market';
import { SelectField } from './picker';
import { SvgIcon } from './SvgIcon';

/** A round flag (served from /flags/<code>.svg) inside a fine ring, so light flags read on any surface. */
export function Flag({ code, size = 'size-7' }: { code?: string; size?: string }) {
  return (
    <span class={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-surface-container ring-1 ring-outline-variant ring-offset-1 ring-offset-surface ${size}`}>
      {code ? <img src={`/flags/${code.toLowerCase()}.svg`} alt="" loading="lazy" decoding="async" class="size-full" /> : <SvgIcon name="public-rounded" class="size-5 text-on-surface-variant" />}
    </span>
  );
}

/** The line under a country field: the currency prices will show in, and why when it is not the country's own. */
export function countryHint(i18n: I18n, country: string, detected = false) {
  const shown = currencyFor(country);
  const own = ownCurrency(country);
  if (shown === own) return i18n.t(detected ? 'auth.countryHint' : 'auth.countryHintChosen', { currency: shown });
  const name = new Intl.DisplayNames([i18n.intl], { type: 'currency' }).of(own) ?? own;
  return i18n.t('auth.countryHintFallback', { currency: shown, own: name });
}

/**
 * Country choice: the field of every other choice (picker.tsx), with the flag
 * and the currency, and a search over every country.
 */
export function CountryPicker({ i18n, value, onChange, label, hint, placeholder, error, shake, onBlur, codes = COUNTRIES, currencies = true }: {
  i18n: I18n;
  value: string;
  onChange: (code: string) => void;
  label: string;
  hint?: string;
  /** While none is picked yet. */
  placeholder?: string;
  error?: string;
  shake?: number;
  onBlur?: () => void;
  /** The countries to offer. */
  codes?: string[];
  /** Show each country's currency, where the choice decides it. */
  currencies?: boolean;
}) {
  const { t } = i18n;
  const options = useMemo(
    () =>
      codes
        .map((code) => ({ code, name: i18n.country(code), currency: ownCurrency(code) }))
        .filter((o) => o.name !== o.code)
        .sort((a, b) => a.name.localeCompare(b.name, i18n.intl))
        .map((o) => ({ value: o.code, label: o.name, lead: <Flag code={o.code} />, find: [o.code, o.currency], ...(currencies ? { detail: o.currency } : {}) })),
    [i18n.intl, codes, currencies],
  );
  return (
    <SelectField
      label={label}
      value={value}
      options={options}
      onChange={onChange}
      i18n={i18n}
      hint={hint}
      placeholder={placeholder}
      error={error}
      shake={shake}
      onBlur={onBlur}
      required
      trailing={currencies && value && <span class="rounded-full bg-surface-container-high px-2.5 py-0.5 text-label-m font-medium tracking-[0.12em] text-on-surface-variant">{currencyFor(value)}</span>}
      finder={{
        label: t('picker.country.search'),
        placeholder: t('picker.country.placeholder'),
        none: (query) => t('picker.country.none', { query }),
        count: (count) => t('picker.country.count', { count }),
        icon: 'public-rounded',
      }}
    />
  );
}
