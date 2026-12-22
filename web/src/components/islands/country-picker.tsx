import { createPortal } from 'preact/compat';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { COUNTRIES, currencyFor, ownCurrency } from '@/lib/market';
import { SearchBar, haptic } from './fields';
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

/** Lower case without accents, so "cote" finds "Côte d'Ivoire". */
const fold = (s: string, locale: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(locale);

/**
 * Country choice in the platform's own style: an outlined field showing the
 * flag, name and currency, opening a menu with a search bar over every
 * country. Arrow keys move through the matches, Enter picks, Escape closes.
 * The menu renders in a top layer on <body>, anchored to the field, so no
 * panel or animated parent can clip it or paint over it; it opens upwards
 * when there is more room above.
 */
export function CountryPicker({ i18n, value, onChange, label, hint, codes = COUNTRIES, currencies = true }: {
  i18n: I18n;
  value: string;
  onChange: (code: string) => void;
  label: string;
  hint?: string;
  /** The countries to offer. */
  codes?: string[];
  /** Show each country's currency, where the choice decides it. */
  currencies?: boolean;
}) {
  const { t } = i18n;
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(value);
  const [mounted, setMounted] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0, width: 0, maxHeight: 400, up: false });
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const options = useMemo(
    () =>
      codes.map((code) => ({ code, name: i18n.country(code), currency: ownCurrency(code) }))
        .filter((o) => o.name !== o.code)
        .sort((a, b) => a.name.localeCompare(b.name, i18n.intl)),
    [i18n.intl, codes],
  );
  const shown = useMemo(() => {
    const q = fold(query.trim(), i18n.intl);
    if (!q) return options;
    const starts = options.filter((o) => fold(o.name, i18n.intl).startsWith(q));
    const rest = options.filter((o) => !starts.includes(o) && (fold(o.name, i18n.intl).includes(q) || o.code.toLowerCase() === q || o.currency.toLowerCase() === q));
    return [...starts, ...rest];
  }, [options, query]);
  const current = options.find((o) => o.code === value);

  useEffect(() => setMounted(true), []);

  // Keep the menu under (or over) the field while the page scrolls, resizes or the keyboard opens.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const field = trigger.current?.getBoundingClientRect();
      if (!field) return;
      const vh = window.visualViewport?.height ?? innerHeight;
      const gap = 6;
      const below = vh - field.bottom - gap - 12;
      const above = field.top - gap - 12;
      const up = below < 280 && above > below;
      const maxHeight = Math.max(200, Math.min(400, up ? above : below));
      // Opening upwards, `top` holds the distance from the viewport's bottom edge.
      setPos({ left: field.left, width: field.width, top: up ? innerHeight - field.top + gap : field.bottom + gap, maxHeight, up });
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
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActive(value);
    setQuery('');
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', away);
    // Wait two frames: the menu must be visible before its search bar can take focus.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        search.current?.focus({ preventScroll: true });
        const picked = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
        if (picked && list.current) list.current.scrollTop = picked.offsetTop - list.current.clientHeight / 2 + picked.clientHeight / 2;
      });
    });
    return () => (cancelAnimationFrame(frame), document.removeEventListener('pointerdown', away));
  }, [open]);

  // The first match is the one Enter picks.
  useEffect(() => {
    if (open && query) setActive(shown[0]?.code ?? '');
    list.current?.scrollTo({ top: 0 });
  }, [query]);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  };
  const choose = (code: string) => {
    onChange(code);
    haptic(6);
    close();
  };
  const move = (step: number) => {
    if (!shown.length) return;
    const i = shown.findIndex((o) => o.code === active);
    const next = i < 0 ? 0 : Math.min(shown.length - 1, Math.max(0, i + step));
    setActive(shown[next]!.code);
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };
  const onTriggerKey = (e: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) (e.preventDefault(), setOpen(true));
  };
  const onSearchKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), move(1));
    else if (e.key === 'ArrowUp') (e.preventDefault(), move(-1));
    else if (e.key === 'PageDown') (e.preventDefault(), move(8));
    else if (e.key === 'PageUp') (e.preventDefault(), move(-8));
    else if (e.key === 'Enter') (e.preventDefault(), active && choose(active));
    else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), close());
    else if (e.key === 'Tab') close(false);
  };

  return (
    <div ref={root} class="relative flex flex-col gap-1">
      <button
        ref={trigger}
        type="button"
        data-ripple
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={`${id}-menu`}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-describedby={hint ? `${id}-help` : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={onTriggerKey}
        class="peer state-layer relative flex h-14 w-full items-center gap-3 rounded-md pr-12 pl-3.5 text-left focus-visible:outline-none"
      >
        <Flag code={value} />
        <span id={`${id}-value`} class="flex-1 truncate text-body-l text-on-surface">
          {current?.name ?? value}
        </span>
        {currencies && <span class="rounded-full bg-surface-container-high px-2.5 py-0.5 text-label-m font-medium tracking-[0.12em] text-on-surface-variant">{currencyFor(value)}</span>}
        <span class={`pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open ? 'rotate-180' : ''}`}>
          <SvgIcon name="expand-more-rounded" class="size-5" />
        </span>
      </button>
      {/* Outline with the label resting in its notch, as on the text fields */}
      <span
        id={`${id}-label`}
        class={`pointer-events-none absolute top-0 left-0 origin-left translate-x-3.5 -translate-y-2.5 scale-75 text-body-l whitespace-nowrap ${open ? 'text-primary' : 'text-on-surface-variant'}`}
      >
        {label}
      </span>
      <fieldset
        aria-hidden="true"
        class={`pointer-events-none absolute inset-x-0 -top-1.5 h-[3.875rem] rounded-md px-2.5 transition-[border-color,border-width] duration-(--duration-effects) ${open ? 'border-2 border-primary' : 'border border-outline peer-hover:border-on-surface peer-focus-visible:border-2 peer-focus-visible:border-primary'}`}
      >
        <legend class="invisible h-3 max-w-full px-1 text-[0.75rem] leading-3 whitespace-nowrap">{label}</legend>
      </fieldset>

      {mounted &&
        createPortal(
          <div
            ref={menu}
            id={`${id}-menu`}
            role="dialog"
            aria-label={label}
            style={{ left: `${pos.left}px`, width: `${pos.width}px`, maxHeight: `${pos.maxHeight}px`, ...(pos.up ? { bottom: `${pos.top}px` } : { top: `${pos.top}px` }) }}
            class={`fixed z-[60] flex flex-col overflow-hidden rounded-[1.75rem] border border-outline-variant/70 bg-surface-container-low shadow-[0_24px_48px_-24px_rgb(0_0_0/0.45)] transition-[opacity,scale,translate,visibility] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${
              pos.up ? 'origin-bottom' : 'origin-top'
            } ${open ? 'visible translate-y-0 scale-100 opacity-100' : `invisible ${pos.up ? 'translate-y-1' : '-translate-y-1'} scale-[0.97] opacity-0`}`}
          >
            <div class="shrink-0 p-2 pb-1">
              {open && (
                <SearchBar
                  id={`${id}-search`}
                  inputRef={search}
                  size="compact"
                  label={t('picker.country.search')}
                  placeholder={t('picker.country.placeholder')}
                  clearLabel={t('search.clear')}
                  value={query}
                  onInput={setQuery}
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={`${id}-list`}
                  aria-autocomplete="list"
                  aria-activedescendant={active && shown.some((o) => o.code === active) ? `${id}-${active}` : undefined}
                  onKeyDown={onSearchKey}
                />
              )}
            </div>
            <p class="sr-only" aria-live="polite">
              {open && query ? t('picker.country.count', { count: shown.length }) : ''}
            </p>
            {shown.length === 0 ? (
              <p class="flex items-center gap-3 px-5 py-6 text-body-m text-on-surface-variant">
                <SvgIcon name="public-rounded" class="size-5 shrink-0" />
                {t('picker.country.none', { query: query.trim() })}
              </p>
            ) : (
              <ul ref={list} id={`${id}-list`} role="listbox" aria-label={label} class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 pt-0.5">
                {open &&
                  shown.map((o, i) => (
                    <li
                      key={o.code}
                      id={`${id}-${o.code}`}
                      role="option"
                      aria-selected={o.code === value}
                      onPointerEnter={() => setActive(o.code)}
                      onClick={() => choose(o.code)}
                      style={{ animationDelay: `${Math.min(i, 8) * 18}ms` }}
                      class={`flex h-12 animate-rise-in cursor-pointer items-center gap-3 rounded-full px-3 transition-colors duration-(--duration-effects) ${o.code === active ? 'bg-surface-container-highest' : ''}`}
                    >
                      <Flag code={o.code} size="size-7" />
                      <span class="flex-1 truncate text-body-l">{o.name}</span>
                      {currencies && <span class="text-label-m tracking-[0.12em] text-on-surface-variant">{o.currency}</span>}
                      <span class="grid size-5 place-items-center text-primary">{o.code === value && <SvgIcon name="check-rounded" class="size-5 animate-pop-in" />}</span>
                    </li>
                  ))}
              </ul>
            )}
          </div>,
          document.body,
        )}
      {hint && (
        <p id={`${id}-help`} class="px-4 pt-0.5 text-body-s text-on-surface-variant">
          {hint}
        </p>
      )}
    </div>
  );
}
