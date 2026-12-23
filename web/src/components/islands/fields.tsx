// Form controls in the Material 3 Expressive style: outlined fields whose label
// sits inside the field and springs up into a notch in the outline when the
// field is focused or filled; supporting text that grows in; a shake and a
// haptic tap when something needs fixing; a code field of single-digit boxes;
// a live password checklist; and the morphing loading indicator.
import type { ComponentChildren, Ref } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { IconName } from '@/lib/icons';
import { SvgIcon } from './SvgIcon';

/** A short vibration where the device supports it; silent everywhere else. */
export const haptic = (pattern: number | number[]) => {
  if ('vibrate' in navigator) navigator.vibrate(pattern);
};

/** Shows its children by growing their height from zero, and hides them the same way. */
export function Reveal({ open, children, class: className = '' }: { open: boolean; children: ComponentChildren; class?: string }) {
  return (
    <div
      class={`grid transition-[grid-template-rows,opacity] duration-(--duration-spatial-fast) ease-(--ease-spatial) ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'} ${className}`}
      aria-hidden={!open}
      // Closed content can't be reached by keyboard or tapped.
      inert={!open}
    >
      <div class="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** Replays the shake animation each time `token` changes (and is not zero). */
function useShake(token: number) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!token || !el) return;
    el.classList.remove('animate-field-shake');
    void el.offsetWidth; // restart the animation
    el.classList.add('animate-field-shake');
  }, [token]);
  return ref;
}

export interface FieldProps {
  id?: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  onBlur?: () => void;
  /** Supporting text under the field. */
  hint?: string;
  error?: string;
  /** Show a check once the value is known to be good. */
  valid?: boolean;
  icon?: IconName;
  /** Extra controls at the end of the field (a show/hide button). */
  trailing?: ComponentChildren;
  /** Change this number to shake the field. */
  shake?: number;
  inputRef?: Ref<HTMLInputElement>;
  onKeyUp?: (e: KeyboardEvent) => void;
  type?: 'text' | 'email' | 'password' | 'tel';
  autoComplete?: string;
  inputMode?: 'numeric' | 'text' | 'email' | 'tel';
  pattern?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  autoFocus?: boolean;
  /** Several lines, growing with the text. */
  multiline?: boolean;
}

/** Outlined text field with a floating label. */
export function Field({ id, label, value, onInput, onBlur, hint, error, valid, icon, trailing, shake = 0, inputRef, multiline = false, ...rest }: FieldProps) {
  const Input = (multiline ? 'textarea' : 'input') as 'input';
  const auto = useId();
  const fieldId = id ?? `f${auto}`;
  const [focused, setFocused] = useState(false);
  const floated = focused || value !== '';
  const help = error ?? hint;
  const shakeRef = useShake(shake);
  const tone = error ? 'error' : focused ? 'primary' : 'outline';
  const ease = 'duration-(--duration-spatial-fast) ease-(--ease-spatial-fast)';

  return (
    <div ref={shakeRef} class="group flex flex-col gap-1">
      <div class="relative">
        {icon && (
          <span
            class={`pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 transition-colors duration-(--duration-effects) ${tone === 'error' ? 'text-error' : focused ? 'text-primary' : 'text-on-surface-variant'}`}
          >
            <SvgIcon name={icon} class="size-5" />
          </span>
        )}
        <Input
          id={fieldId}
          ref={inputRef}
          value={value}
          placeholder=" "
          onInput={(e) => onInput((e.target as HTMLInputElement).value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={help ? `${fieldId}-help` : undefined}
          class={`peer block w-full ${multiline ? 'field-sizing-content min-h-14 resize-none py-4 leading-6' : 'h-14'} rounded-md bg-transparent text-body-l text-on-surface caret-primary outline-none ${icon ? 'pl-12' : 'pl-4'} ${trailing || valid ? 'pr-13' : 'pr-4'}`}
          {...(rest as Record<string, unknown>)}
        />
        {/* The label rests inside the field, then springs up into the outline. */}
        <label
          for={fieldId}
          class={`pointer-events-none absolute top-0 left-0 origin-left text-body-l whitespace-nowrap transition-[translate,scale,color] ${ease} group-has-[input:autofill]:translate-x-3.5 group-has-[input:autofill]:-translate-y-2.5 group-has-[input:autofill]:scale-75 ${
            floated ? 'translate-x-3.5 -translate-y-2.5 scale-75' : `truncate translate-y-4 ${icon ? 'max-w-[calc(100%-4rem)] translate-x-12' : 'max-w-[calc(100%-2rem)] translate-x-4'}`
          } ${tone === 'error' ? 'text-error' : focused ? 'text-primary' : 'text-on-surface-variant'}`}
        >
          {label}
        </label>
        {/* The outline, with a gap that opens for the floated label. */}
        <fieldset
          aria-hidden="true"
          class={`pointer-events-none absolute inset-x-0 -top-1.5 bottom-0 rounded-md px-2.5 transition-[border-color,border-width] duration-(--duration-effects) ${
            tone === 'error' ? 'border-2 border-error' : focused ? 'border-2 border-primary' : 'border border-outline group-hover:border-on-surface'
          }`}
        >
          <legend
            class={`invisible h-3 text-[0.75rem] leading-3 whitespace-nowrap transition-[max-width,padding] ${ease} group-has-[input:autofill]:max-w-full group-has-[input:autofill]:px-1 ${floated ? 'max-w-full px-1' : 'max-w-0 px-0'}`}
          >
            {label}
          </legend>
        </fieldset>
        <span class="absolute top-1/2 right-1 flex -translate-y-1/2 items-center">
          {valid && !error && !trailing && (
            <span class="grid size-12 place-items-center text-primary">
              <SvgIcon name="check-circle-rounded" class="size-5 animate-pop-in" />
            </span>
          )}
          {error && !trailing && (
            <span class="grid size-12 place-items-center text-error">
              <SvgIcon name="error-outline-rounded" class="size-5 animate-pop-in" />
            </span>
          )}
          {trailing}
        </span>
      </div>
      <Reveal open={!!help}>
        <p id={`${fieldId}-help`} class={`px-4 pt-0.5 text-body-s ${error ? 'text-error' : 'text-on-surface-variant'}`} role={error ? 'alert' : undefined}>
          {help}
        </p>
      </Reveal>
    </div>
  );
}

/**
 * The search bar, in three looks: large (the search page) and compact
 * (pickers) are the Material 3 pill on a raised surface; hairline is the
 * header's luxury line that darkens and draws across on focus. A `ghost`
 * completion shows the rest of a guessed word behind the text, in a quieter
 * tone, aligned letter for letter. Extra props (role, aria-*, handlers) go
 * to the input.
 */
export function SearchBar({
  id,
  label,
  value,
  onInput,
  placeholder,
  clearLabel,
  size = 'large',
  ghost = '',
  inputRef,
  ...rest
}: {
  id: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  placeholder: string;
  clearLabel: string;
  size?: 'large' | 'compact' | 'hairline';
  /** The whole guessed query; only the part after `value` is drawn. */
  ghost?: string;
  inputRef?: Ref<HTMLInputElement>;
  [aria: string]: unknown;
}) {
  const look = {
    large: { box: 'h-14 rounded-full bg-surface-container-high', text: 'pr-14 pl-14 text-body-l', icon: 'left-5 size-6', clear: 'right-2 size-10' },
    compact: { box: 'h-12 rounded-full bg-surface-container-high', text: 'pr-12 pl-12 text-body-m', icon: 'left-4 size-5', clear: 'right-1.5 size-9' },
    hairline: { box: 'h-10', text: 'pr-10 pl-8 text-body-m placeholder:text-label-m placeholder:tracking-[0.22em] placeholder:uppercase', icon: 'left-0 size-5', clear: '-right-1 size-9' },
  }[size];
  const rest_of_guess = ghost && value && ghost.toLocaleLowerCase().startsWith(value.toLocaleLowerCase()) ? ghost.slice(value.length) : '';
  return (
    <div class={`group/search relative ${look.box} ${size === 'hairline' ? '' : 'focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-primary'}`}>
      <label for={id} class="sr-only">
        {label}
      </label>
      <span class={`pointer-events-none absolute top-1/2 grid -translate-y-1/2 text-on-surface-variant ${look.icon}`}>
        <SvgIcon name="search-rounded" class="size-full" />
      </span>
      {rest_of_guess && (
        <span aria-hidden="true" class={`pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre ${look.text}`}>
          <span class="invisible">{value}</span>
          <span class="animate-fade-in text-on-surface-variant/55">{rest_of_guess}</span>
        </span>
      )}
      <input
        id={id}
        ref={inputRef}
        type="search"
        value={value}
        onInput={(e) => onInput((e.target as HTMLInputElement).value)}
        placeholder={placeholder}
        maxLength={80}
        autoComplete="off"
        spellcheck={false}
        class={`relative size-full bg-transparent text-on-surface caret-primary outline-none placeholder:text-on-surface-variant focus-visible:outline-none [&::-webkit-search-cancel-button]:hidden ${look.text}`}
        {...(rest as Record<string, unknown>)}
      />
      {size === 'hairline' && (
        <>
          <span aria-hidden="true" class="absolute inset-x-0 bottom-0 h-px bg-outline-variant" />
          <span
            aria-hidden="true"
            class="absolute inset-x-0 bottom-0 h-px origin-left scale-x-0 bg-on-surface transition-transform duration-(--duration-spatial) ease-(--ease-spatial) group-focus-within/search:scale-x-100"
          />
        </>
      )}
      {value && (
        <button
          type="button"
          data-ripple
          aria-label={clearLabel}
          data-tooltip={clearLabel}
          onClick={() => onInput('')}
          class={`state-layer press-morph absolute top-1/2 grid -translate-y-1/2 animate-pop-in place-items-center rounded-full ${look.clear}`}
        >
          <SvgIcon name="close-rounded" class="size-5" />
        </button>
      )}
    </div>
  );
}

/** Password field with a show/hide button and a Caps Lock warning. */
export function PasswordField(props: FieldProps & { showLabel: string; hideLabel: string; capsLabel: string }) {
  const { showLabel, hideLabel, capsLabel, hint, ...rest } = props;
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  return (
    <Field
      {...rest}
      type={shown ? 'text' : 'password'}
      hint={caps ? capsLabel : hint}
      onKeyUp={(e) => setCaps(e.getModifierState?.('CapsLock') ?? false)}
      trailing={
        <button
          type="button"
          data-ripple
          onClick={() => {
            setShown((s) => !s);
            haptic(6);
          }}
          aria-label={shown ? hideLabel : showLabel}
          aria-pressed={shown}
          class="state-layer press-morph grid size-12 place-items-center text-on-surface-variant"
        >
          <span class="grid transition-[rotate,scale] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) aria-pressed:rotate-180">
            <SvgIcon name={shown ? 'visibility-off-outline-rounded' : 'visibility-outline-rounded'} class="size-5 animate-pop-in" key={String(shown)} />
          </span>
        </button>
      }
    />
  );
}

export const PASSWORD_RULES = [
  { key: 'auth.rule.length', test: (p: string) => p.length >= 12 },
  { key: 'auth.rule.upper', test: (p: string) => /[A-Z]/.test(p) },
  { key: 'auth.rule.lower', test: (p: string) => /[a-z]/.test(p) },
  { key: 'auth.rule.digit', test: (p: string) => /\d/.test(p) },
] as const;
export const passwordStrong = (p: string) => PASSWORD_RULES.every((r) => r.test(p));

/** Live checklist and strength bar for a new password, matching the Cognito policy. */
export function PasswordRules({ value, open, t }: { value: string; open: boolean; t: (key: string) => string }) {
  const met = PASSWORD_RULES.map((r) => r.test(value));
  const score = met.filter(Boolean).length;
  const bar = ['bg-error', 'bg-error', 'bg-tertiary', 'bg-tertiary', 'bg-primary'][score];
  return (
    <Reveal open={open}>
      <div class="flex flex-col gap-2.5 px-1 pt-1">
        <div class="grid grid-cols-4 gap-1.5" role="meter" aria-label={t('auth.strength')} aria-valuemin={0} aria-valuemax={4} aria-valuenow={score}>
          {met.map((_, i) => (
            <span key={i} class="h-1.5 overflow-hidden rounded-full bg-surface-container-highest">
              <span class={`block h-full rounded-full transition-[width,background-color] duration-(--duration-spatial) ease-(--ease-spatial) ${i < score ? `w-full ${bar}` : 'w-0'}`} />
            </span>
          ))}
        </div>
        <ul class="grid grid-cols-2 gap-x-4 gap-y-1.5">
          {PASSWORD_RULES.map((r, i) => (
            <li key={r.key} class={`flex items-center gap-2 text-body-s transition-colors duration-(--duration-effects) ${met[i] ? 'text-on-surface' : 'text-on-surface-variant'}`}>
              <span
                class={`grid size-4.5 shrink-0 place-items-center rounded-full transition-[background-color,scale] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${met[i] ? 'scale-100 bg-primary text-on-primary' : 'scale-90 border border-outline'}`}
              >
                {met[i] && <SvgIcon name="check-rounded" class="size-3.5 animate-pop-in" />}
              </span>
              {t(r.key)}
            </li>
          ))}
        </ul>
      </div>
    </Reveal>
  );
}

/** A one-time code as single-digit boxes: typing moves on, backspace moves back, pasting fills them all. */
export function CodeField({
  length = 6,
  value,
  onInput,
  onComplete,
  label,
  error,
  shake = 0,
  sent = true,
}: {
  length?: number;
  value: string;
  onInput: (v: string) => void;
  onComplete?: (v: string) => void;
  label: string;
  error?: string;
  shake?: number;
  /** The code was sent to this device, so it is asked for at once and may be filled in. */
  sent?: boolean;
}) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const shakeRef = useShake(shake);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');
  const id = useId();

  const set = (next: string) => {
    const clean = next.replace(/\D/g, '').slice(0, length);
    onInput(clean);
    if (clean.length === length) onComplete?.(clean);
    return clean;
  };
  const focus = (i: number) => boxes.current[Math.max(0, Math.min(length - 1, i))]?.focus();

  useEffect(() => {
    if (shake) focus(value.length);
  }, [shake]);

  return (
    <div ref={shakeRef} class="flex flex-col gap-2">
      <span id={`${id}-label`} class="px-1 text-label-l text-on-surface-variant">
        {label}
      </span>
      <div class="flex justify-between gap-2" role="group" aria-labelledby={`${id}-label`}>
        {digits.map((d, i) => (
          <input
            key={i}
            ref={(el) => {
              boxes.current[i] = el;
            }}
            value={d}
            inputMode="numeric"
            autoComplete={sent && i === 0 ? 'one-time-code' : 'off'}
            aria-label={`${label} ${i + 1}`}
            aria-invalid={error ? true : undefined}
            maxLength={length}
            autoFocus={sent && i === 0}
            onFocus={(e) => (e.target as HTMLInputElement).select()}
            onInput={(e) => {
              let typed = (e.target as HTMLInputElement).value.replace(/\D/g, '');
              // Typing over a filled box gives "old+new": keep the new digit.
              if (typed.length === 2 && d && typed.startsWith(d)) typed = typed.slice(1);
              if (!typed) return set(value.slice(0, i) + value.slice(i + 1));
              // A paste or autofill of the whole code lands in one box.
              const next = typed.length > 1 ? typed : value.slice(0, i) + typed + value.slice(i + 1);
              const clean = set(typed.length > 1 ? typed : next);
              haptic(5);
              focus(typed.length > 1 ? clean.length : i + 1);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Backspace' && !d) {
                e.preventDefault();
                set(value.slice(0, i - 1) + value.slice(i));
                focus(i - 1);
              } else if (e.key === 'ArrowLeft') focus(i - 1);
              else if (e.key === 'ArrowRight') focus(i + 1);
            }}
            class={`h-14 w-full min-w-0 rounded-md border bg-transparent text-center font-display text-headline-m text-on-surface lining-nums caret-primary outline-none transition-[border-color,border-radius,scale] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) focus:scale-105 focus:rounded-[18px] focus:border-2 ${
              error ? 'border-2 border-error' : d ? 'border-on-surface focus:border-primary' : 'border-outline focus:border-primary'
            }`}
          />
        ))}
      </div>
      <Reveal open={!!error}>
        <p class="px-1 text-body-s text-error" role="alert">
          {error}
        </p>
      </Reveal>
    </div>
  );
}

/** The Material 3 Expressive loading indicator: a shape that morphs and turns. */
export function LoadingIndicator({ class: className = 'size-6', label }: { class?: string; label?: string }) {
  return (
    <span class={`inline-grid place-items-center ${className}`} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span class="m3-loader size-full bg-current" />
    </span>
  );
}

/**
 * Outlined select in the same style as Field, with its label always resting in
 * the outline. A `placeholder` adds an empty first choice, for a value that
 * has to be picked or may be left out.
 */
export function SelectField({
  id,
  label,
  value,
  options,
  onChange,
  onBlur,
  icon,
  hint,
  error,
  shake = 0,
  placeholder,
  autoComplete,
  required,
}: {
  id: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  onBlur?: () => void;
  icon?: IconName;
  hint?: string;
  error?: string;
  /** Change this number to shake the field. */
  shake?: number;
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
}) {
  const shakeRef = useShake(shake);
  const help = error ?? hint;
  return (
    <div ref={shakeRef} class="group flex flex-col gap-1">
      <div class="relative">
        {icon && (
          <span class="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-on-surface-variant transition-colors group-focus-within:text-primary">
            <SvgIcon name={icon} class="size-5" />
          </span>
        )}
        <select
          id={id}
          value={value}
          onChange={(e) => onChange((e.target as HTMLSelectElement).value)}
          onBlur={onBlur}
          required={required}
          aria-invalid={error ? true : undefined}
          aria-describedby={help ? `${id}-help` : undefined}
          class={`peer h-14 w-full cursor-pointer appearance-none truncate rounded-md bg-transparent pr-12 text-body-l outline-none ${value === '' ? 'text-on-surface-variant' : 'text-on-surface'} ${icon ? 'pl-12' : 'pl-4'}`}
          {...(autoComplete ? { autoComplete } : {})}
        >
          {placeholder !== undefined && (
            <option value="" class="bg-surface text-on-surface-variant">
              {placeholder}
            </option>
          )}
          {options.map((o) => (
            <option key={o.value} value={o.value} class="bg-surface text-on-surface">
              {o.label}
            </option>
          ))}
        </select>
        <label
          for={id}
          class={`pointer-events-none absolute top-0 left-0 origin-left translate-x-3.5 -translate-y-2.5 scale-75 text-body-l whitespace-nowrap ${error ? 'text-error' : 'text-on-surface-variant group-focus-within:text-primary'}`}
        >
          {label}
        </label>
        <fieldset
          aria-hidden="true"
          class={`pointer-events-none absolute inset-x-0 -top-1.5 bottom-0 rounded-md px-2.5 transition-[border-color,border-width] duration-(--duration-effects) ${
            error ? 'border-2 border-error' : 'border border-outline group-hover:border-on-surface group-focus-within:border-2 group-focus-within:border-primary'
          }`}
        >
          <legend class="invisible h-3 max-w-full px-1 text-[0.75rem] leading-3 whitespace-nowrap">{label}</legend>
        </fieldset>
        <span class="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-focus-within:rotate-180">
          <SvgIcon name="expand-more-rounded" class="size-5" />
        </span>
      </div>
      <Reveal open={!!help}>
        <p id={`${id}-help`} class={`px-4 pt-0.5 text-body-s ${error ? 'text-error' : 'text-on-surface-variant'}`} role={error ? 'alert' : undefined}>
          {help}
        </p>
      </Reveal>
    </div>
  );
}

/** Material 3 switch: the thumb grows when on, swells while pressed, and shows a check. */
export function Switch({ checked, onChange, label, describedBy }: { checked: boolean; onChange: (on: boolean) => void; label: string; describedBy?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={() => {
        onChange(!checked);
        haptic(checked ? 6 : [6, 30, 6]);
      }}
      class={`group relative inline-flex h-8 w-13 shrink-0 items-center rounded-full border-2 transition-colors duration-(--duration-effects) ${
        checked ? 'border-primary bg-primary' : 'border-outline bg-surface-container-highest'
      }`}
    >
      <span
        class={`grid place-items-center rounded-full shadow-sm transition-[translate,width,height,background-color] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-active:size-7 ${
          checked ? 'size-6 translate-x-[1.375rem] bg-on-primary text-primary' : 'size-4 translate-x-1.5 bg-outline text-transparent'
        }`}
      >
        {checked && <SvgIcon name="check-rounded" class="size-4 animate-pop-in" />}
      </span>
    </button>
  );
}
