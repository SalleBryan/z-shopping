// Choosing one of several, in the platform's own style instead of the
// browser's list: an outlined field that opens a menu. The menu is drawn in a
// top layer on <body>, anchored to what opened it, so no panel can clip it, and
// it opens upwards when there is more room above. Arrow keys move, Enter picks,
// Escape closes, and typing finds; a long list has a search bar.
import type { ComponentChildren, RefObject } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import type { IconName } from '@/lib/icons';
import { Reveal, SearchBar, haptic, useShake } from './fields';
import { SvgIcon } from './SvgIcon';

export interface Choice {
  value: string;
  label: string;
  /** In front of it: a flag, a picture. */
  lead?: ComponentChildren;
  /** Quietly at its end. */
  detail?: string;
  /** Other words that find it, whole. */
  find?: string[];
}
/** The words of the search bar. */
export interface Finder {
  label: string;
  placeholder: string;
  none: (query: string) => string;
  count: (count: number) => string;
  icon?: IconName;
}
/** With more choices than this, the menu has a search bar. */
const MANY = 9;
/** The least width of a menu whose choices have a detail, and the space to the edge of the screen, in pixels. */
const WIDE = 300;
const EDGE = 8;
/** How long letters typed one after the other are one word. */
const WORD = 700;

/**
 * Keeps what opens from a field beside it while the page scrolls, resizes or
 * the keyboard opens: under it, or over it when there is more room there.
 * `room`: how much it needs under the field; `least`: its least width.
 */
export function useBeside(open: boolean, anchor: RefObject<HTMLElement | null>, room: number, least = 0) {
  const [pos, setPos] = useState({ left: 0, top: 0, width: 0, maxHeight: 400, up: false });
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const field = anchor.current?.getBoundingClientRect();
      if (!field) return;
      const vh = window.visualViewport?.height ?? innerHeight;
      const gap = 6;
      const below = vh - field.bottom - gap - 12;
      const above = field.top - gap - 12;
      const up = below < room && above > below;
      const maxHeight = Math.max(200, Math.min(400, up ? above : below));
      // Opening upwards, `top` holds the distance from the viewport's bottom edge.
      const width = Math.min(innerWidth - 2 * EDGE, Math.max(field.width, least));
      setPos({ left: Math.max(EDGE, Math.min(field.left, innerWidth - width - EDGE)), width, top: up ? innerHeight - field.top + gap : field.bottom + gap, maxHeight, up });
    };
    place();
    addEventListener('scroll', place, { passive: true, capture: true });
    addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    return () => {
      removeEventListener('scroll', place, { capture: true });
      removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
    };
  }, [open, room, least]);
  return pos;
}
/** How that opens and closes, growing from the field. */
export const besideClass = (open: boolean, up: boolean) =>
  `fixed z-[60] rounded-[1.75rem] border border-outline-variant/70 bg-surface-container-low text-on-surface shadow-[0_24px_48px_-24px_rgb(0_0_0/0.45)] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${up ? 'origin-bottom' : 'origin-top'} ${
    open ? 'visible translate-y-0 scale-100 opacity-100 transition-[opacity,scale,translate]' : `invisible transition-[opacity,scale,translate,visibility] ${up ? 'translate-y-1' : '-translate-y-1'} scale-[0.97] opacity-0`
  }`;

/** Lower case without accents, so "cote" finds "Côte d'Ivoire". */
const fold = (s: string, locale: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(locale);

export function OptionMenu({ id, label, open, anchor, value, options, i18n, finder, onChoose, onClose }: {
  id: string;
  label: string;
  open: boolean;
  /** What it opens from: the menu is as wide, and stays beside it. */
  anchor: RefObject<HTMLElement | null>;
  value: string;
  options: Choice[];
  i18n: I18n;
  finder?: Finder;
  onChoose: (value: string) => void;
  /** `refocus`: back to what opened it. */
  onClose: (refocus: boolean) => void;
}) {
  const { t, intl } = i18n;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(value);
  const [mounted, setMounted] = useState(false);
  const pos = useBeside(open, anchor, Math.min(280, options.length * 48 + 16), options.some((o) => o.detail) ? WIDE : 0);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const words: Finder = finder ?? { label: t('picker.search'), placeholder: t('picker.search'), none: (q) => t('picker.none', { query: q }), count: (count) => t('picker.count', { count }) };
  const searching = options.length > MANY;

  const shown = useMemo(() => {
    const q = fold(query.trim(), intl);
    if (!q) return options;
    const starts = options.filter((o) => fold(o.label, intl).startsWith(q));
    const rest = options.filter((o) => !starts.includes(o) && (fold(o.label, intl).includes(q) || o.find?.some((x) => x.toLowerCase() === q)));
    return [...starts, ...rest];
  }, [options, query]);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    setActive(options.some((o) => o.value === value) ? value : (options[0]?.value ?? ''));
    setQuery('');
    const away = (e: PointerEvent) => !anchor.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && onClose(false);
    document.addEventListener('pointerdown', away);
    // It is visible from the first frame it is open, so it can take focus in the next.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        (searching ? search : list).current?.focus({ preventScroll: true });
        const picked = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
        if (picked && list.current) list.current.scrollTop = picked.offsetTop - list.current.clientHeight / 2 + picked.clientHeight / 2;
      });
    });
    return () => (cancelAnimationFrame(frame), document.removeEventListener('pointerdown', away));
  }, [open]);

  // The first match is the one Enter picks.
  useEffect(() => {
    if (!open || !query) return;
    setActive(shown[0]?.value ?? '');
    list.current?.scrollTo({ top: 0 });
  }, [query]);

  const choose = (next: string) => {
    onChoose(next);
    haptic(6);
    onClose(true);
  };
  const to = (index: number) => {
    const next = Math.min(shown.length - 1, Math.max(0, index));
    if (!shown[next]) return;
    setActive(shown[next].value);
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };
  const onKey = (e: KeyboardEvent) => {
    const at = shown.findIndex((o) => o.value === active);
    const moves: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 8, PageUp: at - 8, ...(searching ? {} : { Home: 0, End: shown.length - 1 }) };
    if (e.key in moves) to(moves[e.key]!);
    else if (e.key === 'Enter' || (e.key === ' ' && !searching)) shown[at] && choose(active);
    else if (e.key === 'Escape') (e.stopPropagation(), onClose(true));
    else if (e.key === 'Tab') return onClose(true);
    else if (!searching && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const { text, at: then } = typed.current;
      typed.current = { text: (e.timeStamp - then < WORD ? text : '') + fold(e.key, intl), at: e.timeStamp };
      const found = shown.findIndex((o) => fold(o.label, intl).startsWith(typed.current.text));
      if (found >= 0) to(found);
    } else return;
    e.preventDefault();
  };

  const optionId = (v: string) => `${id}-o-${v}`;
  const pointed = shown.some((o) => o.value === active) ? optionId(active) : undefined;
  if (!mounted) return null;
  return createPortal(
    <div
      ref={menu}
      id={`${id}-menu`}
      style={{ left: `${pos.left}px`, width: `${pos.width}px`, maxHeight: `${pos.maxHeight}px`, ...(pos.up ? { bottom: `${pos.top}px` } : { top: `${pos.top}px` }) }}
      class={`flex flex-col overflow-hidden ${besideClass(open, pos.up)}`}
    >
      {searching && (
        <div class="shrink-0 p-2 pb-1">
          {open && (
            <SearchBar
              id={`${id}-search`}
              inputRef={search}
              size="compact"
              label={words.label}
              placeholder={words.placeholder}
              clearLabel={t('search.clear')}
              value={query}
              onInput={setQuery}
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-autocomplete="list"
              aria-activedescendant={pointed}
              onKeyDown={onKey}
            />
          )}
        </div>
      )}
      <p class="sr-only" aria-live="polite">
        {open && query ? words.count(shown.length) : ''}
      </p>
      {shown.length === 0 ? (
        <p class="flex items-center gap-3 px-5 py-6 text-body-m text-on-surface-variant">
          <SvgIcon name={words.icon ?? 'search-rounded'} class="size-5 shrink-0" />
          {words.none(query.trim())}
        </p>
      ) : (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          aria-activedescendant={searching ? undefined : pointed}
          onKeyDown={searching ? undefined : onKey}
          class={`min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 outline-none ${searching ? 'pt-0.5' : ''}`}
        >
          {open &&
            shown.map((o, i) => (
              <li
                key={o.value}
                id={optionId(o.value)}
                role="option"
                aria-selected={o.value === value}
                onPointerMove={() => o.value !== active && setActive(o.value)}
                onClick={() => choose(o.value)}
                style={{ animationDelay: `${Math.min(i, 8) * 18}ms` }}
                class={`flex min-h-12 animate-rise-in cursor-pointer items-center gap-3 rounded-[1.375rem] py-2 transition-colors duration-(--duration-effects) ${o.lead ? 'px-3' : 'px-4'} ${o.value === active ? 'bg-surface-container-highest' : ''}`}
              >
                {o.lead}
                <span class={`flex-1 text-body-l leading-6 ${o.value === value ? 'font-medium' : ''}`}>{o.label}</span>
                {o.detail && <span class="text-label-m tracking-[0.12em] text-on-surface-variant">{o.detail}</span>}
                <span class="grid size-5 shrink-0 place-items-center text-primary">{o.value === value && <SvgIcon name="check-rounded" class="size-5 animate-pop-in" />}</span>
              </li>
            ))}
        </ul>
      )}
    </div>,
    document.body,
  );
}

/** The state of a menu and of the button that opens it. */
export function useMenu(id: string, onLeave?: () => void) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const onClose = (refocus: boolean) => {
    setOpen(false);
    if (refocus) anchor.current?.focus({ preventScroll: true });
    onLeave?.();
  };
  return {
    open,
    menu: { id, open, anchor, onClose },
    button: {
      ref: anchor,
      type: 'button' as const,
      role: 'combobox' as const,
      'aria-haspopup': 'listbox' as const,
      'aria-expanded': open,
      'aria-controls': `${id}-list`,
      onClick: () => (open ? onClose(true) : setOpen(true)),
      onKeyDown: (e: KeyboardEvent) => ['ArrowDown', 'ArrowUp'].includes(e.key) && (e.preventDefault(), setOpen(true)),
    },
  };
}

/**
 * One of several, as an outlined field in the same style as Field, with its
 * label always resting in the outline. `placeholder` is what an empty one says;
 * where it may be left out (not `required`) it can also be picked again.
 */
export function SelectField({ id: given, label, value, options, onChange, onBlur, i18n, icon, hint, error, shake = 0, placeholder = '', required, disabled, autoComplete, trailing, finder }: {
  id?: string;
  label: string;
  value: string;
  options: Choice[];
  onChange: (value: string) => void;
  /** The menu closed, whether or not something was picked. */
  onBlur?: () => void;
  i18n: I18n;
  icon?: IconName;
  hint?: string;
  error?: string;
  /** Change this number to shake the field. */
  shake?: number;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  /** Lets the browser fill it in, with the name or the value of a choice. */
  autoComplete?: string;
  trailing?: ComponentChildren;
  finder?: Finder;
}) {
  const auto = useId();
  const id = given ?? `s${auto}`;
  const { open, menu, button } = useMenu(id, onBlur);
  const shakeRef = useShake(shake);
  const help = error ?? hint;
  const current = options.find((o) => o.value === value);
  const choices = useMemo(() => (required || !placeholder ? options : [{ value: '', label: placeholder }, ...options]), [options, required, placeholder]);
  return (
    <div ref={shakeRef} class="group flex flex-col gap-1">
      <div class="relative">
        <button
          {...button}
          id={id}
          data-ripple
          disabled={disabled}
          aria-labelledby={`${id}-label ${id}-value`}
          aria-invalid={error ? true : undefined}
          aria-required={required}
          aria-describedby={help ? `${id}-help` : undefined}
          class={`peer state-layer relative flex h-14 w-full items-center gap-3 rounded-md pr-12 text-left focus-visible:outline-none disabled:opacity-60 ${current?.lead ? 'pl-3.5' : 'pl-4'}`}
        >
          {current?.lead ?? (icon && <SvgIcon name={icon} class={`size-5 shrink-0 ${open ? 'text-primary' : 'text-on-surface-variant'}`} />)}
          <span id={`${id}-value`} class={`flex-1 truncate text-body-l ${current ? 'text-on-surface' : 'text-on-surface-variant'}`}>
            {current?.label ?? (value || placeholder)}
          </span>
          {trailing}
          <span class={`pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open ? 'rotate-180' : ''}`}>
            <SvgIcon name="expand-more-rounded" class="size-5" />
          </span>
        </button>
        {autoComplete && (
          <input
            class="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            autoComplete={autoComplete}
            value={current?.label ?? ''}
            onInput={(e) => {
              const said = fold(e.currentTarget.value.trim(), i18n.intl);
              const found = options.find((o) => fold(o.label, i18n.intl) === said || o.value.toLowerCase() === said);
              if (found) onChange(found.value);
            }}
          />
        )}
        {/* Outline with the label resting in its notch, as on the text fields */}
        <span
          id={`${id}-label`}
          class={`pointer-events-none absolute top-0 left-0 origin-left translate-x-3.5 -translate-y-2.5 scale-75 text-body-l whitespace-nowrap ${error ? 'text-error' : open ? 'text-primary' : 'text-on-surface-variant peer-focus-visible:text-primary'}`}
        >
          {label}
        </span>
        <fieldset
          aria-hidden="true"
          class={`pointer-events-none absolute inset-x-0 -top-1.5 bottom-0 rounded-md px-2.5 transition-[border-color,border-width] duration-(--duration-effects) ${
            error ? 'border-2 border-error' : open ? 'border-2 border-primary' : 'border border-outline peer-enabled:peer-hover:border-on-surface peer-focus-visible:border-2 peer-focus-visible:border-primary'
          }`}
        >
          <legend class="invisible h-3 max-w-full px-1 text-[0.75rem] leading-3 whitespace-nowrap">{label}</legend>
        </fieldset>
      </div>
      <OptionMenu {...menu} label={label} value={value} options={choices} i18n={i18n} finder={finder} onChoose={onChange} />
      <Reveal open={!!help}>
        <p id={`${id}-help`} class={`px-4 pt-0.5 text-body-s ${error ? 'text-error' : 'text-on-surface-variant'}`} role={error ? 'alert' : undefined}>
          {help}
        </p>
      </Reveal>
    </div>
  );
}
