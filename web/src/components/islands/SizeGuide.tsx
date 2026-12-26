// What each size of a product measures, where that is taken, and which size is
// closest to one the shopper owns. Opened beside the sizes of a product
// (ProductPurchase.tsx) and loaded only then. A product nobody has measured yet
// says so, with how to ask the shop and how long there is to send it back.
import { useState } from 'preact/hooks';
import { contactsOf } from '@/lib/about';
import type { I18n } from '@/lib/i18n';
import { pageCountry } from '@/lib/market';
import { closestSize, inMillimetres, isLength, kindOf, readLength, sayLength, unitFor, type MeasureId, type Measures, type Unit } from '@/lib/measures';
import { returnTerms, shopReturns } from '@/lib/returns';
import { shop } from '@/lib/shop';
import { whatsApp } from '@/lib/whatsapp';
import { Field, haptic, Reveal } from './fields';
import { MeasureDrawing } from './measure-visuals';
import { Sheet } from './sheet';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { Button, Segments } from './ui';

export interface SizeGuideProps {
  name: string;
  path: string;
  category: string;
  subcategory: string;
  sizes: string[];
  sizeLabels: Record<string, string>;
  measures?: Measures;
  /** The size already picked. */
  size: string;
  soldOut: (size: string) => boolean;
  /** A sold-out size can be chosen too, to be told when it is back. */
  pickable?: boolean;
  i18n: I18n;
  onPick: (size: string) => void;
  onClose: () => void;
}
const OPTION = 'state-layer press-morph border border-outline-variant transition-[background-color,border-color,color] duration-(--duration-effects) aria-checked:border-inverse-surface aria-checked:bg-inverse-surface aria-checked:text-inverse-on-surface';

export default function SizeGuide({ name, path, category, subcategory, sizes, sizeLabels, measures, size: picked, soldOut, pickable = false, i18n, onPick, onClose }: SizeGuideProps) {
  const { t, intl } = i18n;
  const kind = kindOf(category, subcategory)!;
  const given = kind.measures.filter((id) => sizes.some((s) => measures?.[s]?.[id] !== undefined));
  const ids = given.length ? given : kind.measures;
  const [active, setActive] = useState<MeasureId>(ids[0]!);
  const [size, setSize] = useState(picked || sizes.find((s) => measures?.[s]) || sizes[0]!);
  const [unit, setUnit] = useState<Unit>(() => unitFor(pageCountry()));
  const [mine, setMine] = useState<Partial<Record<MeasureId, string>>>({});
  const [left, setLeft] = useState<MeasureId[]>([]);
  const say = (id: MeasureId, mm: number) => sayLength(mm, id, intl, unit);
  const nameOf = (s: string) => sizeLabels[s] ?? s;
  const value = (s: string, id: MeasureId) => {
    const mm = measures?.[s]?.[id];
    return mm === undefined ? undefined : say(id, mm);
  };
  const owned = Object.fromEntries(ids.map((id) => [id, readLength(mine[id] ?? '', id, unit)]));
  const closest = closestSize(sizes, measures ?? {}, owned);
  const many = sizes.length > 1;
  const chosen = (s: string) => (setSize(s), haptic(6));

  const stage = (
    <div class="lux-banner relative isolate grid shrink-0 grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] items-center gap-4 overflow-clip rounded-[1.25rem] p-4 text-on-surface">
      <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
      <MeasureDrawing drawing={kind.drawing} active={active} label={t(`measure.${active}`)} class="max-h-44 w-full" />
      <div key={active} class="flex min-w-0 animate-fade-in flex-col gap-1.5" aria-live="polite">
        <p class="text-body-m font-medium">{t(`measure.${active}`)}</p>
        {given.length > 0 && <p key={`${size}${unit}`} class="animate-fade-in font-display text-headline-m leading-none lining-nums tabular-nums">{value(size, active) ?? <span class="text-title-m">{t('guide.missing')}</span>}</p>}
        <p class="text-body-s text-on-surface-variant">{t(`measure.${active}.how`)}</p>
      </div>
    </div>
  );
  const list = ids.length > 1 && (
    <div role="radiogroup" aria-label={t('guide.which')} class={`grid gap-2 ${ids.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
      {ids.map((id) => (
        <button key={id} type="button" role="radio" aria-checked={id === active} data-ripple onClick={() => (setActive(id), haptic(6))} class={`${OPTION} press-card flex min-h-17 min-w-0 flex-col items-start justify-center gap-1 px-4 py-3 text-left max-[23rem]:px-3`}>
          <span class="text-label-l font-medium">{t(`measure.${id}`)}</span>
          {given.length > 0 && <span class="text-body-m whitespace-nowrap tabular-nums opacity-75">{value(size, id) ?? t('guide.missing')}</span>}
        </button>
      ))}
    </div>
  );

  const terms = returnTerms(pageCountry()).within;
  const asked = t('guide.ask.message', { name, link: `${import.meta.env.DEV ? shop.url : location.origin}${path}` });
  const contacts = contactsOf(shop.business).map((c) => (c.id === 'whatsapp' ? { ...c, href: whatsApp(asked, c.text) } : c));

  return (
    <Sheet
      titleId="guide-title"
      i18n={i18n}
      onClose={onClose}
      head={
        <h2 id="guide-title" class="min-w-0 font-display text-headline-s leading-tight">
          {t(given.length ? 'guide.title' : 'guide.help')}
        </h2>
      }
      foot={
        given.length && many
          ? (close) => (
              <Button type="button" variant="inverse" class="w-full rounded-full" disabled={soldOut(size) && !pickable} onClick={() => close(() => onPick(size))}>
                {t(soldOut(size) && !pickable ? 'product.sizeSoldOut' : 'guide.choose', { size: nameOf(size) })}
              </Button>
            )
          : undefined
      }
    >
      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-1 pb-5 md:px-6">
        {stage}
        {given.length > 0 ? (
          <>
            {(many || !ids.every(inMillimetres)) && (
              <div class="-mb-1 flex min-h-11 items-center justify-between gap-3">
                <p class={`${LABEL} text-on-surface-variant`}>{t(many ? 'product.size' : 'guide.all')}</p>
                {!ids.every(inMillimetres) && (
                  <Segments
                    label={t('guide.unit')}
                    value={unit}
                    options={(['cm', 'in'] as const).map((id) => ({ id, label: t(`guide.unit.${id}`) }))}
                    onChange={(to) => (setUnit(to), setMine({}), setLeft([]))}
                  />
                )}
              </div>
            )}
            {many && (
              <div role="radiogroup" aria-label={t('product.size')} class="flex flex-wrap gap-2">
                {sizes.map((s) => (
                  <span key={s} class="relative">
                    <button type="button" role="radio" aria-checked={s === size} aria-label={[nameOf(s), value(s, active) ?? t('guide.missing')].join(', ')} data-ripple onClick={() => chosen(s)} class={`${OPTION} flex min-h-13 min-w-13 flex-col items-center justify-center rounded-2xl px-2 py-1.5 sm:min-w-15`}>
                      <span class={`text-label-l font-medium ${soldOut(s) ? 'line-through opacity-70' : ''}`}>{nameOf(s)}</span>
                      <span class="text-label-m whitespace-nowrap tabular-nums opacity-75">{value(s, active) ?? '-'}</span>
                    </button>
                    {closest?.close && closest.size === s && (
                      <span aria-hidden="true" class="pointer-events-none absolute -top-1.5 -right-1.5 grid size-5.5 animate-pop-in place-items-center rounded-full bg-brand text-surface">
                        <SvgIcon name="check-rounded" class="size-4" />
                      </span>
                    )}
                  </span>
                ))}
              </div>
            )}
            {list}
            <section class="mt-1 flex flex-col gap-4 rounded-[1.25rem] border border-outline-variant/60 p-4">
              <div class="flex flex-col gap-1">
                <h3 class="font-display text-title-l">{t('guide.compare')}</h3>
                <p class="text-body-m text-on-surface-variant">{t(many ? 'guide.compare.text' : 'guide.compare.one')}</p>
              </div>
              <div class={`grid gap-3 ${given.length > 1 ? 'sm:grid-cols-2' : ''}`}>
                {given.map((id) => {
                  const text = mine[id] ?? '';
                  const good = isLength(id, owned[id]);
                  return (
                    <div key={id} onFocusCapture={() => setActive(id)}>
                      <Field
                        label={t(`measure.${id}`)}
                        value={text}
                        inputMode="decimal"
                        autoComplete="off"
                        maxLength={6}
                        error={text.trim() && !good && left.includes(id) ? t('guide.wrong') : undefined}
                        onInput={(v) => setMine((now) => ({ ...now, [id]: v }))}
                        onBlur={() => setLeft((now) => [...now, id])}
                        trailing={<span class="pr-3.5 text-label-l text-on-surface-variant">{t(`guide.unit.${inMillimetres(id) ? 'mm' : unit}`)}</span>}
                      />
                    </div>
                  );
                })}
              </div>
              <div class="-mt-4">
                <Reveal open={!!closest}>
                  {closest && (
                    <div class="mt-4 flex flex-col gap-3 rounded-2xl bg-secondary-container p-4 text-on-secondary-container" role="status">
                      <p class="flex items-start gap-2.5 text-title-m font-medium">
                        <SvgIcon name={closest.close ? 'check-circle-rounded' : 'info-outline-rounded'} class="mt-0.5 size-5 shrink-0" />
                        <span class="min-w-0" data-tooltip={t('guide.rule')}>
                          {t(many ? (closest.close ? 'guide.closest' : 'guide.far') : closest.close ? 'guide.same' : 'guide.other', { size: nameOf(closest.size) })}
                        </span>
                      </p>
                      <ul class="flex flex-col gap-1.5">
                        {closest.differences.map(({ id, by }) => (
                          <li key={id} class="flex items-baseline justify-between gap-3 text-body-m">
                            <span>{t(`measure.${id}`)}</span>
                            <span class="font-medium tabular-nums">{by ? t(by > 0 ? 'guide.more' : 'guide.less', { length: say(id, Math.abs(by)) }) : t('guide.equal')}</span>
                          </li>
                        ))}
                      </ul>
                      {many && closest.size !== size && (
                        <Button type="button" variant="text" class="rounded-full border border-current" onClick={() => chosen(closest.size)}>
                          {t('guide.see', { size: nameOf(closest.size) })}
                        </Button>
                      )}
                    </div>
                  )}
                </Reveal>
              </div>
            </section>
          </>
        ) : (
          <>
            <div class="flex flex-col gap-1.5">
              <h3 class="font-display text-title-l">{t('guide.none')}</h3>
              <p class="text-body-m text-on-surface-variant">{t(contacts.length ? 'guide.none.ask' : 'guide.none.wait')}</p>
            </div>
            {list}
            {contacts.length > 0 && (
              <div class="flex flex-wrap gap-2">
                {contacts.map((c, i) => (
                  <a key={c.id} href={c.href} data-ripple {...(c.id === 'whatsapp' ? { target: '_blank', rel: 'noopener noreferrer' } : {})} class={`state-layer press-morph inline-flex h-12 items-center gap-2 rounded-full px-5 text-label-l font-medium whitespace-nowrap ${i ? 'border border-outline' : 'bg-inverse-surface text-inverse-on-surface'}`}>
                    <SvgIcon name={c.icon} class="size-5" />
                    {t(`guide.ask.${c.id}`)}
                  </a>
                ))}
              </div>
            )}
            <p class="flex items-start gap-3 rounded-2xl bg-surface-container p-4 text-body-m">
              <SvgIcon name="replay-rounded" class="size-5 shrink-0 text-brand" />
              {t(shopReturns.outcomes.length > 1 ? 'product.returns' : `product.returnsOnly.${shopReturns.outcomes[0]}`, { period: t(`return.period.${terms.working ? 'working' : 'days'}`, { count: terms.days }) })}
            </p>
          </>
        )}
      </div>
    </Sheet>
  );
}
