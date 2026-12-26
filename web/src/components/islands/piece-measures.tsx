// The step of the product editor where each size is measured, one size at a
// time, beside a drawing that shows where. It can be skipped, but a number that
// is given has to make sense (src/lib/measures.ts).
import { useEffect, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { inMillimetres, isLength, kindOf, largerBefore, measuredSizes, measureRules, readLength, sayLength, writeLength, type MeasureId } from '@/lib/measures';
import type { Piece } from '@/lib/piece-draft';
import { Field, haptic, Reveal } from './fields';
import { MeasureDrawing } from './measure-visuals';
import { SvgIcon } from './SvgIcon';
import { Button } from './ui';

/** What was typed and is not a number: it stays wrong until it is one, or is taken out. */
const NOT_ONE = -1;

export function MeasuresStep({ piece, edit, asked, i18n, panel, chip }: { piece: Piece; edit: (change: (p: Piece) => Piece) => void; asked: number; i18n: I18n; panel: string; chip: string }) {
  const { t, size: named, sizeLabel, intl } = i18n;
  const ids = kindOf(piece.category, piece.subcategory)?.measures ?? [];
  const drawing = kindOf(piece.category, piece.subcategory)?.drawing;
  const { sizes } = piece;
  const wrongAt = sizes.find((s) => ids.some((id) => piece.measures?.[s]?.[id] !== undefined && !isLength(id, piece.measures[s][id])));
  const ready = measuredSizes(piece);
  const [size, setSize] = useState(wrongAt ?? sizes.find((s) => !ready.includes(s)) ?? sizes[0] ?? '');
  const [active, setActive] = useState<MeasureId | undefined>(ids[0]);
  /** As it is being typed, by size and measurement. */
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<string[]>([]);
  const fields = useRef<HTMLDivElement>(null);
  const next = sizes.slice(sizes.indexOf(size) + 1).find((s) => !ready.includes(s)) ?? sizes.find((s) => s !== size && !ready.includes(s));

  // Publishing or going on found a wrong number: show the size it is in.
  useEffect(() => void (asked && wrongAt && setSize(wrongAt)), [asked]);

  const type = (id: MeasureId, text: string) => {
    setTexts((now) => ({ ...now, [`${size} ${id}`]: text }));
    edit((p) => {
      const own = { ...p.measures?.[size] };
      if (text.trim()) own[id] = readLength(text, id) ?? NOT_ONE;
      else delete own[id];
      const { [size]: _, ...others } = p.measures ?? {};
      const measures = Object.keys(own).length ? { ...others, [size]: own } : others;
      return { ...p, measures: Object.keys(measures).length ? measures : undefined };
    });
  };
  const written = (id: MeasureId) => {
    const text = texts[`${size} ${id}`];
    const mm = piece.measures?.[size]?.[id];
    if (text !== undefined && (text.trim() ? (readLength(text, id) ?? NOT_ONE) : undefined) === mm) return text;
    return mm === undefined || mm === NOT_ONE ? '' : writeLength(mm, id, intl);
  };
  const focus = (at: number) => fields.current?.querySelectorAll('input')[at]?.focus();
  const goTo = (to: string, andType = false) => {
    setSize(to);
    haptic(6);
    if (andType) requestAnimationFrame(() => focus(0));
  };
  /** Enter goes to the next field, then to the next size, so a phone's keyboard stays up. */
  const onKeyDown = (e: KeyboardEvent, at: number) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (at < ids.length - 1) focus(at + 1);
    else if (next) goTo(next, true);
    else (e.target as HTMLElement).blur();
  };

  if (!drawing || !sizes.length)
    return (
      <section class={panel}>
        <h3 class="font-display text-headline-s">{t('products.field.measures')}</h3>
        <p class="rounded-2xl border border-dashed border-outline-variant p-4 text-body-m text-on-surface-variant">{t('products.measures.later')}</p>
      </section>
    );
  const all = ready.length === sizes.length;
  return (
    <section class={panel}>
      <div class="flex flex-col gap-1">
        <h3 class="font-display text-headline-s">{t('products.field.measures')}</h3>
        <p class="text-body-m text-on-surface-variant">{t('products.measures.text')}</p>
      </div>
      {sizes.length > 1 && (
        <div class="flex flex-wrap gap-2" role="group" aria-label={t('products.field.sizes')}>
          {sizes.map((s) => (
            <button key={s} type="button" data-ripple aria-pressed={s === size} aria-label={ready.includes(s) ? t('products.measures.done', { size: named(s) }) : named(s)} class={`${chip} min-w-13 ${ready.includes(s) ? 'pr-4 pl-3' : 'px-4'}`} onClick={() => goTo(s)}>
              {ready.includes(s) && <SvgIcon name="check-rounded" class="size-4.5 animate-pop-in" />}
              {named(s)}
            </button>
          ))}
        </div>
      )}
      <div class="grid grid-cols-[minmax(0,1fr)] gap-4 @lg:grid-cols-2 @lg:items-start">
        <div class="lux-banner relative isolate grid grid-cols-2 items-center gap-x-4 gap-y-2 overflow-clip rounded-[1.25rem] p-4 text-on-surface @lg:grid-cols-1 @lg:justify-items-center @lg:text-center">
          <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
          <MeasureDrawing drawing={drawing} active={active} label={active ? t(`measure.${active}`) : ''} class="h-32 w-full @lg:h-48" />
          {active && (
            <div key={active} class="flex min-h-14 animate-fade-in flex-col gap-0.5" aria-live="polite">
              <p class="font-display text-title-l leading-tight">{t(`measure.${active}`)}</p>
              <p class="text-body-m text-on-surface-variant">{t(`measure.${active}.how`)}</p>
            </div>
          )}
        </div>
        <div ref={fields} key={size} class="flex animate-fade-in flex-col gap-3">
          {sizes.length > 1 && <h4 class="text-title-m font-medium">{sizeLabel(size)}</h4>}
          {ids.map((id, at) => {
            const mm = piece.measures?.[size]?.[id];
            const good = isLength(id, mm);
            const bad = mm !== undefined && !good && (asked > 0 || left.includes(`${size} ${id}`));
            const larger = largerBefore(piece, size, id);
            const { least, most } = measureRules[id];
            return (
              <div key={id} onFocusCapture={() => setActive(id)} onKeyDown={(e) => onKeyDown(e, at)}>
                <Field
                  label={t(`measure.${id}`)}
                  value={written(id)}
                  inputMode="decimal"
                  enterKeyHint={at < ids.length - 1 || next ? 'next' : 'done'}
                  autoComplete="off"
                  maxLength={6}
                  shake={bad ? asked : 0}
                  error={bad ? t('products.measures.wrong', { least: writeLength(least, id, intl), most: sayLength(most, id, intl) }) : undefined}
                  hint={larger ? t('products.measures.larger', { size: named(larger), length: sayLength(piece.measures![larger]![id]!, id, intl) }) : undefined}
                  onInput={(v) => type(id, v)}
                  onBlur={() => setLeft((now) => [...now, `${size} ${id}`])}
                  trailing={
                    <span class="flex items-center gap-1.5 pr-3.5 text-label-l text-on-surface-variant">
                      {good && <SvgIcon name="check-circle-rounded" class="size-5 animate-pop-in text-primary" />}
                      {t(`guide.unit.${inMillimetres(id) ? 'mm' : 'cm'}`)}
                    </span>
                  }
                />
              </div>
            );
          })}
          <div class="-mt-3">
            <Reveal open={ready.includes(size) && !!next}>
              {next && (
                <Button type="button" variant="tonal" class="mt-3 w-full rounded-full" onClick={() => goTo(next, true)}>
                  {t('products.measures.next', { size: named(next) })}
                  <SvgIcon name="arrow-forward-rounded" class="size-5" />
                </Button>
              )}
            </Reveal>
          </div>
        </div>
      </div>
      <p class="flex items-start gap-2 text-body-m text-on-surface-variant" aria-live="polite">
        <SvgIcon name={all ? 'check-circle-rounded' : 'info-outline-rounded'} class={`mt-px size-5 shrink-0 ${all ? 'text-brand' : ''}`} />
        {t(all ? 'products.measures.all' : ready.length ? 'products.measures.some' : 'products.measures.skip', { count: ready.length, of: sizes.length })}
      </p>
    </section>
  );
}
