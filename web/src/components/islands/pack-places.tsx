// Where an order's pieces are, in a shop with several places: one place packs
// all of it, or each packs its part, or everything is brought to one of them
// first. Without a word from anyone, an order is given to the first place that
// has all of it (src/lib/places.ts).
import { useState } from 'preact/hooks';
import type { OrderAction, ShopOrder } from '@/lib/admin';
import type { I18n } from '@/lib/i18n';
import { nameOf, type HeldLine, type partsOf, type Place } from '@/lib/places';
import type { ReorderFacts } from '@/lib/reorder';
import { Reveal } from './fields';
import { PieceList } from './orders-ui';
import { SelectField } from './picker';
import { Building } from './places-ui';
import { SvgIcon } from './SvgIcon';
import { Button } from './ui';

/** Takes back that something is packed. */
export const NotPacked = ({ label, busy, onClick }: { label: string; busy: boolean; onClick: () => void }) => (
  <button type="button" data-ripple disabled={busy} onClick={onClick} class="state-layer press-morph -ml-3 inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-left text-label-l font-medium text-on-surface-variant">
    <SvgIcon name="undo-rounded" class="size-5 shrink-0" />
    {label}
  </button>
);

export function PackPlaces({ order, parts, places, mine, facts, may, busy, act, i18n }: { order: ShopOrder; parts: ReturnType<typeof partsOf>; places: Place[]; /** The one place this person works in. */ mine?: string; facts: Record<string, ReorderFacts>; may: boolean; busy: boolean; act: (action: OrderAction) => unknown; i18n: I18n }) {
  const { t } = i18n;
  const split = parts.length > 1;
  const name = (id?: string) => nameOf(places, id, t);
  const kindOf = (id: string) => places.find((p) => p.id === id)?.kind ?? 'warehouse';
  /** Where all of it could be packed instead: in a place that sends orders. */
  const elsewhere = places.filter((p) => p.sends && (split || p.id !== parts[0]!.place) && (!mine || mine === p.id));
  const [asking, setAsking] = useState(false);
  const [to, setTo] = useState(elsewhere[0]?.id ?? '');
  const coming = (order.held ?? []).filter((h) => h.from);
  const from = [...new Set(coming.map((h) => name(h.from)))].join(', ');
  const count = (lines: HeldLine[]) => lines.reduce((n, h) => n + h.quantity, 0);
  const started = parts.some((p) => p.packed);
  return (
    <div class="flex flex-col gap-3">
      <ul class={`grid gap-3 ${split ? '@2xl:grid-cols-2' : ''}`} aria-label={t('admin.where')}>
        {parts.map((part) => (
          <li key={part.place} class="flex min-w-0 flex-col gap-3 rounded-[1.5rem] bg-surface p-3.5 sm:p-4">
            <div class="flex items-center gap-3.5">
              <Building kind={kindOf(part.place)} boxes={count(part.lines)} />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="text-label-l text-on-surface-variant">{t(split ? 'admin.where.part' : 'admin.where.all', { count: count(part.lines) })}</span>
                <span class="truncate text-title-m font-medium">{name(part.place)}</span>
              </span>
              {part.packed && (
                <span class="inline-flex h-8 shrink-0 animate-pop-in items-center gap-1.5 rounded-full bg-secondary-container pr-3 pl-2 text-label-l font-medium text-on-secondary-container">
                  <SvgIcon name="check-circle-rounded" class="size-5" />
                  {t('admin.where.packed')}
                </span>
              )}
            </div>
            {split && (
              <PieceList
                items={part.lines.map((h) => ({ ...h, name: order.items.find((i) => i.productId === h.productId)!.name }))}
                facts={facts}
                i18n={i18n}
              />
            )}
            {split && may && !part.packed && (!mine || mine === part.place) && (
              <Button type="button" variant="inverse" busy={busy} class="mt-auto w-full rounded-full" onClick={() => act({ do: 'pack', place: part.place })}>
                {t('admin.where.pack')}
              </Button>
            )}
            {split && may && part.packed && (!mine || mine === part.place) && <NotPacked label={t('admin.unpack')} busy={busy} onClick={() => act({ do: 'unpack', place: part.place })} />}
          </li>
        ))}
      </ul>
      {coming.length > 0 && (
        <div class="flex animate-rise-in flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-[1.5rem] border border-brand/50 p-4">
          <p class="flex min-w-0 items-center gap-3 text-body-l">
            <span class="lux-way shrink-0" aria-hidden="true">
              <SvgIcon name="trolley-outline-rounded" class="size-5" />
            </span>
            {t('admin.where.coming', { count: count(coming), from })}
          </p>
          {may && (!mine || mine === parts[0]!.place) && (
            <Button type="button" variant="tonal" busy={busy} class="rounded-full" onClick={() => act({ do: 'brought' })}>
              {t('admin.where.came')}
            </Button>
          )}
        </div>
      )}
      {may && !started && !!order.held?.length && elsewhere.length > 0 && (
        <div>
          <Reveal open={!asking}>
            <button type="button" data-ripple onClick={() => setAsking(true)} class="state-layer press-morph -ml-3 inline-flex min-h-10 items-center rounded-full px-3 text-left text-label-l font-medium underline underline-offset-4">
              {t(split ? 'admin.where.together' : 'admin.where.other')}
            </button>
          </Reveal>
          <Reveal open={asking}>
            <div class="flex flex-col gap-3 pt-1">
              <p class="max-w-prose text-body-m text-on-surface-variant">{t('admin.where.bringText')}</p>
              <div class="flex flex-wrap items-center gap-3">
                <div class="w-full sm:w-72">
                  <SelectField label={t('admin.where.pick')} value={to} options={elsewhere.map((p) => ({ value: p.id, label: name(p.id) }))} onChange={setTo} i18n={i18n} />
                </div>
                <Button type="button" variant="inverse" busy={busy} class="rounded-full" onClick={() => act({ do: 'bring', to })}>
                  {t('admin.where.bring')}
                </Button>
                <Button type="button" variant="text" onClick={() => setAsking(false)}>
                  {t('common.cancel')}
                </Button>
              </div>
            </div>
          </Reveal>
        </div>
      )}
    </div>
  );
}
