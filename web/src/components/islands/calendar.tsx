// Picking a day, in the platform's own style instead of the browser's: an
// outlined field that opens a month. Arrow keys move by days and weeks, Page
// Up and Page Down by months, Home and End along the week; Escape closes.
import { createPortal } from 'preact/compat';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { monthOf, monthsAfter, weeksOf, weekStart } from '@/lib/months';
import { dayAfter, dayText } from '@/lib/promos';
import { Reveal, haptic } from './fields';
import { besideClass, useBeside } from './picker';
import { SvgIcon } from './SvgIcon';

/** The height of a month of six weeks, which stays on the screen even where neither side of the field has room, and the least it is wide, in pixels. */
const TALL = 400;
const WIDE = 320;

export function DateField({ label, value, onChange, min, max, today, placeholder, clear, hint, error, i18n }: {
  label: string;
  /** Days are written as 2026-12-31. */
  value: string;
  onChange: (day: string) => void;
  min?: string;
  max?: string;
  /** The day it is, which is marked. */
  today: string;
  /** What an empty one says. */
  placeholder: string;
  /** Empties it again; only where it may be left out. */
  clear?: string;
  hint?: string;
  error?: string;
  i18n: I18n;
}) {
  const { t, intl } = i18n;
  const id = `d${useId()}`;
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const inside = (day: string) => (min && day < min ? min : max && day > max ? max : day);
  /** The day the arrow keys are on. */
  const [at, setAt] = useState(inside(value || today));
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const pos = useBeside(open, anchor, TALL, WIDE);
  useEffect(() => setMounted(true), []);
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) anchor.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !anchor.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node) && close(false);
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  useEffect(() => {
    if (!open || !moved.current) return;
    // It is visible from the first frame it is open, so it can take focus in the next.
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>(`[data-day="${at}"]`)?.focus({ preventScroll: true }))));
    return () => cancelAnimationFrame(frame);
  }, [open, at]);

  const toggle = () => {
    if (open) return close(true);
    moved.current = true;
    setAt(inside(value || today));
    setOpen(true);
  };
  const pick = (day: string) => {
    onChange(day);
    haptic(6);
    close(true);
  };
  const month = monthOf(at);
  const start = weekStart(intl);
  const weeks = weeksOf(month, start);
  const turn = (months: number) => {
    moved.current = false;
    setAt(inside(monthsAfter(at, months)));
    haptic(6);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return e.stopPropagation(), e.preventDefault(), close(true);
    if (!(e.target instanceof HTMLElement) || !e.target.dataset.day) return;
    const week = weeks.find((w) => w.includes(at))!;
    const to: Record<string, string> = {
      ArrowLeft: dayAfter(at, -1), ArrowRight: dayAfter(at, 1), ArrowUp: dayAfter(at, -7), ArrowDown: dayAfter(at, 7),
      Home: week[0]!, End: week[6]!, PageUp: monthsAfter(at, -1), PageDown: monthsAfter(at, 1),
    };
    if (!to[e.key]) return;
    e.preventDefault();
    moved.current = true;
    setAt(inside(to[e.key]!));
  };
  const help = error ?? hint;
  const arrow = 'state-layer press-morph grid size-11 place-items-center rounded-full disabled:opacity-35';

  return (
    <div class="group flex flex-col gap-1">
      <div class="relative">
        <button
          ref={anchor}
          type="button"
          id={id}
          data-ripple
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-labelledby={`${id}-label ${id}-value`}
          aria-invalid={error ? true : undefined}
          aria-describedby={help ? `${id}-help` : undefined}
          onClick={toggle}
          class="peer state-layer relative flex h-14 w-full items-center gap-3 rounded-md px-4 text-left focus-visible:outline-none"
        >
          <span id={`${id}-value`} class={`min-w-0 flex-1 truncate text-body-l first-letter:uppercase ${value ? 'text-on-surface' : 'text-on-surface-variant'}`}>
            {value ? dayText(intl, value, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : placeholder}
          </span>
          <SvgIcon name="calendar-month-outline-rounded" class={`size-5 shrink-0 ${open ? 'text-primary' : 'text-on-surface-variant'}`} />
        </button>
        <span id={`${id}-label`} class={`pointer-events-none absolute top-0 left-0 origin-left translate-x-3.5 -translate-y-2.5 scale-75 text-body-l whitespace-nowrap ${error ? 'text-error' : open ? 'text-primary' : 'text-on-surface-variant peer-focus-visible:text-primary'}`}>
          {label}
        </span>
        <fieldset
          aria-hidden="true"
          class={`pointer-events-none absolute inset-x-0 -top-1.5 bottom-0 rounded-md px-2.5 transition-[border-color,border-width] duration-(--duration-effects) ${
            error ? 'border-2 border-error' : open ? 'border-2 border-primary' : 'border border-outline peer-hover:border-on-surface peer-focus-visible:border-2 peer-focus-visible:border-primary'
          }`}
        >
          <legend class="invisible h-3 max-w-full px-1 text-[0.75rem] leading-3 whitespace-nowrap">{label}</legend>
        </fieldset>
      </div>
      {mounted &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            aria-label={label}
            onKeyDown={onKey}
            style={{ left: `${pos.left}px`, width: `${Math.min(pos.width, 360)}px`, [pos.up ? 'bottom' : 'top']: `max(8px, min(${pos.top}px, 100dvh - ${TALL + 8}px))` }}
            class={`flex flex-col gap-1 p-3 ${besideClass(open, pos.up)}`}
          >
            <div class="flex items-center justify-between">
              <button type="button" data-ripple class={arrow} aria-label={t('calendar.back')} disabled={!!min && month <= monthOf(min)} onClick={() => turn(-1)}>
                <SvgIcon name="chevron-left-rounded" class="size-6" />
              </button>
              <p key={month} aria-live="polite" class="animate-fade-in font-display text-title-l first-letter:uppercase">
                {dayText(intl, `${month}-01`, { month: 'long', year: 'numeric' })}
              </p>
              <button type="button" data-ripple class={arrow} aria-label={t('calendar.next')} disabled={!!max && month >= monthOf(max)} onClick={() => turn(1)}>
                <SvgIcon name="chevron-right-rounded" class="size-6" />
              </button>
            </div>
            <div key={`${month}-days`} role="grid" aria-label={t('calendar.pick')} class="grid animate-fade-in gap-y-0.5">
              <div role="row" class="grid grid-cols-7">
                {weeks[0]!.map((day) => (
                  <span key={day} role="columnheader" aria-label={dayText(intl, day, { weekday: 'long' })} class="grid h-8 place-items-center text-label-m text-on-surface-variant uppercase">
                    {dayText(intl, day, { weekday: 'narrow' })}
                  </span>
                ))}
              </div>
              {weeks.map((week) => (
                <div key={week[0]} role="row" class="grid grid-cols-7 justify-items-center">
                  {week.map((day) => {
                    if (monthOf(day) !== month) return <span key={day} role="gridcell" />;
                    const picked = day === value;
                    return (
                      <span key={day} role="gridcell" aria-selected={picked}>
                        <button
                          type="button"
                          data-day={day}
                          data-ripple
                          tabIndex={open && day === at ? 0 : -1}
                          disabled={day !== inside(day)}
                          aria-label={dayText(intl, day, { weekday: 'long', day: 'numeric', month: 'long' })}
                          aria-current={day === today ? 'date' : undefined}
                          onClick={() => pick(day)}
                          class={`state-layer press-morph grid size-10 place-items-center rounded-full text-body-l tabular-nums disabled:text-on-surface-variant/45 ${picked ? 'bg-inverse-surface text-inverse-on-surface' : day === today ? 'ring-1 ring-brand ring-inset' : ''}`}
                        >
                          {Number(day.slice(8))}
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            {clear && value && (
              <button type="button" data-ripple onClick={() => pick('')} class="state-layer press-morph h-11 self-center rounded-full px-5 text-label-l font-medium">
                {clear}
              </button>
            )}
          </div>,
          document.body,
        )}
      <Reveal open={!!help}>
        <p id={`${id}-help`} class={`px-4 pt-0.5 text-body-s ${error ? 'text-error' : 'text-on-surface-variant'}`} role={error ? 'alert' : undefined}>
          {help}
        </p>
      </Reveal>
    </div>
  );
}
