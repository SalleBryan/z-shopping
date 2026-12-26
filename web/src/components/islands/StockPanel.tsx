// The stock of one product: a shelf for each size of a colour, where someone
// adds what arrived or types what they count (src/lib/stockroom.ts), and
// everything that was changed about it. The numbers are kept while they look
// at another product, until they are saved. In a shop with several places they
// are for one of them, and pieces can be sent from one to another.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { peopleIn, toldOnceIn } from '@/lib/alerts';
import type { I18n } from '@/lib/i18n';
import { variantKey } from '@/lib/inventory';
import type { ProductFacts } from '@/lib/products';
import { MAIN, nameOf as placeNameOf, type Place } from '@/lib/places';
import { after, everywhere, levelOf, most, netOf, onShelf, piecesIn, piecesOf, refillFrom, shelfOf, standOf, variantsOf, type ShopStock, type StockAction, type StockChange, type Way } from '@/lib/stockroom';
import { haptic } from './fields';
import { SelectField } from './picker';
import { PlacePick, Route, TransferCard } from './places-ui';
import { Emblem, LABEL } from './stage';
import { Shelf } from './stock-visuals';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, Notice, QuantityStepper, Segments } from './ui';

export interface Shade {
  id: string;
  label: string;
  hex: string;
}
export type StockFacts = Omit<ProductFacts, 'placeholder'> & { colors: Shade[]; sizes: string[] };
export type StockItem = StockFacts & Omit<ShopStock, 'colors' | 'card'>;
/** Numbers that are not saved yet. `rev`: the stock they were typed over. */
export type Mode = Way | 'move';
export interface Typed {
  way: Mode;
  /** In which place, and where to when they are moved. */
  place: string;
  to?: string;
  rev?: string;
  numbers: Record<string, number>;
}

const LOG_ICONS = { arrived: 'local-shipping-outline-rounded', counted: 'playlist-add-check-rounded', stop: 'all-inclusive', move: 'trolley-outline-rounded', here: 'inventory-2-outline-rounded', undo: 'undo-rounded' } as const;
/** As many sizes of a change as are shown before the rest is asked for. */
const FEW = 5;

interface Props {
  item: StockItem;
  places: Place[];
  /** The place it opens on, and the only one this person works in. */
  start?: string;
  mine?: string;
  department: string;
  typed?: Typed;
  onTyped: (typed: Typed | undefined) => void;
  i18n: I18n;
  act: (action: StockAction) => Promise<ShopStock>;
  onBack?: () => void;
  /** The next one that was never counted, while going through them. */
  next?: { name: string; go: () => void };
}

export function StockPanel({ item, places, start, mine, department, typed, onTyped, i18n, act, onBack, next }: Props) {
  const { t, has, date } = i18n;
  const several = places.length > 1;
  const variants = variantsOf(item);
  const whole = { ...item, ...everywhere(item, places) };
  const stand = standOf(whole);
  /** Nothing of it is counted, so there is nothing to add to yet. */
  const fresh = !places.some((p) => variants.some((v) => shelfOf(item, p.id).left[v] !== undefined));
  const [picked, setPicked] = useState(() => mine ?? start ?? places.find((p) => variants.some((v) => shelfOf(item, p.id).left[v] !== undefined))?.id ?? places[0]!.id);
  const place = mine ?? typed?.place ?? picked;
  /** What the place has: the numbers below are about it. */
  const here = { ...item, ...shelfOf(item, place) };
  const hasSome = piecesIn(here.left) > 0;
  const way: Mode = fresh || (typed?.way === 'move' && !several) ? 'counted' : (typed?.way ?? 'arrived');
  const to = typed?.to ?? (places.find((p) => p.id !== place && p.id === MAIN) ?? places.find((p) => p.id !== place))?.id;
  const numbers = typed?.way === way ? typed.numbers : {};
  const [color, setColor] = useState(() => item.colors.find((c) => item.sizes.some((s) => !['fine', 'open'].includes(levelOf(here.left[variantKey(c.id, s)]))))?.id ?? item.colors.find((c) => item.sizes.some((s) => levelOf(here.left[variantKey(c.id, s)]) !== 'fine'))?.id ?? item.colors[0]!.id);
  const [busy, setBusy] = useState<StockAction['do']>();
  const [done, setDone] = useState<StockChange['what']>();
  const [error, setError] = useState('');
  const head = useRef<HTMLElement>(null);

  const shade = item.colors.find((c) => c.id === color) ?? item.colors[0]!;
  const pieces = way === 'move' ? Object.fromEntries(Object.entries(numbers).filter(([, n]) => n > 0)) : piecesOf(way, numbers, here);
  const changes = Object.keys(pieces).length;
  const adding = Object.values(pieces).reduce((n, x) => n + x, 0);
  const sizeOf = (size: string) => (has(`size.${size}`) ? t(`size.${size}`) : size);
  const nameOf = (variant: string) => {
    const [c, s] = variant.split('|') as [string, string];
    const label = item.colors.find((x) => x.id === c)?.label ?? c;
    return item.colors.length > 1 || s === 'one-size' ? [label, ...(s === 'one-size' ? [] : [sizeOf(s)])].join(' ') : sizeOf(s);
  };

  /** Back to nothing typed, still adding or counting as before. */
  const begin = (as: Mode, where = place, then: Partial<Typed> = {}) => (setDone(undefined), setError(''), setPicked(where), onTyped({ way: as, place: where, rev: item.rev, numbers: {}, ...then }));
  const clear = () => (way === 'arrived' ? onTyped(undefined) : begin(way, place, { to }));
  const type = (given: Record<string, number | undefined>) => {
    const all = Object.fromEntries(Object.entries({ ...numbers, ...given }).filter((x): x is [string, number] => x[1] !== undefined));
    setDone(undefined);
    setError('');
    // Someone else's change in the meantime is to be noticed, so what these were typed over is kept with them.
    if (!Object.keys(all).length) return clear();
    onTyped({ way, place, ...(way === 'move' ? { to } : {}), rev: Object.keys(numbers).length ? typed!.rev : item.rev, numbers: all });
  };
  const run = async (action: StockAction) => {
    setPicked(place);
    setBusy(action.do);
    setError('');
    setDone(undefined);
    try {
      await act(action);
      onTyped(undefined);
      setDone(action.do);
      haptic([10, 40, 10]);
      head.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      haptic([30, 40, 30]);
      head.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    setBusy(undefined);
  };
  // After someone else's change, the numbers stay and go over the stock as it is now.
  useEffect(() => {
    if (error && typed && typed.rev !== item.rev) onTyped({ ...typed, rev: item.rev });
  }, [error, item.rev]);

  const shelves = item.sizes.map((size) => {
    const v = variantKey(shade.id, size);
    const left = here.left[v];
    const sold = here.waiting[v] ?? 0;
    const by = (pieces[v] ?? 0) * (way === 'move' ? -1 : 1);
    return { v, size, left, sold, by, now: v in pieces ? after(left, by) : left, shelf: onShelf(here, v) };
  });
  const fullest = Math.max(...shelves.map((s) => s.sold + Math.max(s.left ?? 0, s.now ?? 0)), 1);
  // Who is told once this is saved: what customers can buy decides, not what lies elsewhere.
  const told = way === 'move' || !places.find((p) => p.id === place)?.sends ? 0 : toldOnceIn(item.asked, whole.left, { ...whole.left, ...Object.fromEntries(Object.entries(pieces).map(([v, by]) => [v, after(whole.left[v], by)])) });
  const uncounted = variants.filter((v) => here.left[v] === undefined && !(v in numbers));
  const refill = several && way !== 'move' && places.find((p) => p.id === place)?.sends ? refillFrom(item, place, places, variants) : undefined;
  const placeName = (id?: string) => placeNameOf(places, id, t);
  const moves = item.moves ?? [];
  const quick = 'state-layer press-morph inline-flex h-10 items-center gap-1.5 rounded-full border border-outline-variant pr-4 pl-3 text-label-l font-medium whitespace-nowrap';

  return (
    <article class={`@container flex min-w-0 animate-fade-in flex-col gap-4 ${onBack ? 'pt-3' : ''}`}>
      {onBack && (
        <button type="button" data-ripple onClick={onBack} class="state-layer press-morph -ml-2 inline-flex h-11 w-fit items-center gap-1.5 rounded-full pr-4 pl-2 text-label-l font-medium whitespace-nowrap">
          <SvgIcon name="arrow-back-rounded" class="size-5" />
          {t('products.back')}
        </button>
      )}
      <header ref={head} class="flex scroll-mt-24 items-center gap-4 px-1 sm:gap-5">
        <span class="grid h-24 w-19 shrink-0 place-items-center overflow-hidden rounded-t-full rounded-b-lg bg-surface-container shadow-[0_0_0_3px_var(--md-surface),0_0_0_4px_var(--brand)]">
          {!item.image && <Emblem id="counted" class="size-9 opacity-50" />}
          {item.image && <img src={item.image} alt="" width={76} height={96} class={`lux-settle size-full object-cover ${item.hidden ? 'opacity-55 grayscale' : ''}`} />}
        </span>
        <div class="flex min-w-0 flex-col gap-1">
          <p class="truncate text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{[item.brandName, department].filter(Boolean).join(' · ')}</p>
          <h2 class="font-display text-headline-s leading-tight text-balance sm:text-headline-m">{item.name}</h2>
          <p class="text-body-m text-on-surface-variant tabular-nums">
            {[fresh ? t('stock.level.open') : t('stock.left', { count: stand.left }), ...(stand.waiting ? [t('stock.sold', { count: stand.waiting })] : []), ...(item.hidden ? [t('products.tag.hidden')] : [])].join(' · ')}
          </p>
        </div>
      </header>

      {error && <Notice tone="error">{error}</Notice>}
      {done && (
        <div class="flex animate-rise-in flex-wrap items-center justify-between gap-3 rounded-[1.25rem] bg-secondary-container py-3 pr-3 pl-4 text-on-secondary-container" role="status">
          <span class="flex min-h-10 items-center gap-2 text-body-m font-medium">
            <SvgIcon name="check-circle-rounded" class="size-5 shrink-0" />
            {t(`stock.done.${done}`)}
          </span>
          {next && done !== 'stop' && (
            <Button type="button" variant="inverse" class="max-w-full rounded-full" onClick={next.go}>
              <span class="truncate">{t('products.next', { name: next.name })}</span>
              <SvgIcon name="arrow-forward-rounded" class="size-5 shrink-0" />
            </Button>
          )}
        </div>
      )}

      {moves.length > 0 && (
        <section class="flex flex-col gap-2.5">
          <h3 class={`${LABEL} px-1 text-on-surface-variant`}>{t('stock.list.moving')}</h3>
          <ul class="flex flex-col gap-2.5">
            {moves.map((m) => (
              <TransferCard key={m.id} move={m} places={places} mine={mine} busy={busy === 'here' || busy === 'undo'} labelOf={nameOf} i18n={i18n} act={(a) => void run({ ...a, id: item.id, rev: item.rev })} />
            ))}
          </ul>
        </section>
      )}

      {several && (
        <PlacePick
          places={places}
          at={place}
          mine={mine}
          leftIn={(id) => {
            const { left } = shelfOf(item, id);
            return Object.keys(left).length ? piecesIn(left) : undefined;
          }}
          onPick={(id) => begin(way === 'move' ? 'arrived' : way, id)}
          i18n={i18n}
        />
      )}

      <form
        class="flex flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-3.5 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!changes || busy) return;
          const about = { id: item.id, rev: typed?.rev, pieces };
          void run(way === 'move' ? { do: way, from: place, to: to!, ...about } : { do: way, ...(several ? { place } : {}), ...about });
        }}
      >
        <div class="flex flex-col gap-3">
          {!fresh && (
            <Segments
              value={way}
              label={t('stock.way')}
              options={several ? (['arrived', 'counted', 'move'] as const).map((id) => ({ id: id as Mode, label: t(`stock.short.${id}`) })) : (['arrived', 'counted'] as const).map((id) => ({ id: id as Mode, label: t(`stock.${id}`) }))}
              onChange={(id) => begin(id)}
            />
          )}
          <p class="max-w-prose text-body-m text-on-surface-variant">{t(fresh ? 'stock.open.hint' : way === 'move' && !hasSome ? 'stock.move.none' : way === 'arrived' && !places.find((p) => p.id === place)?.sends ? 'stock.arrived.hintKept' : `stock.${way}.hint`)}</p>
          {way === 'move' && hasSome && (
            <div class="flex animate-rise-in flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:gap-5">
              <Route from={places.find((p) => p.id === place)?.kind ?? 'shop'} to={places.find((p) => p.id === to)?.kind ?? 'shop'} />
              <div class="w-full sm:max-w-72">
                <SelectField label={t('stock.move.to')} value={to ?? ''} options={places.filter((p) => p.id !== place).map((p) => ({ value: p.id, label: placeName(p.id) }))} onChange={(id) => onTyped({ way: 'move', place, to: id, rev: typed?.rev, numbers })} i18n={i18n} />
              </div>
            </div>
          )}
          {refill && !Object.keys(numbers).length && (
            <div class="flex animate-rise-in flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl bg-surface-container-low py-2.5 pr-2.5 pl-4">
              <span class="text-body-m">{t('stock.refill', { count: piecesIn(refill.pieces), place: placeName(refill.place) })}</span>
              {!mine && (
                <Button type="button" variant="tonal" class="rounded-full" onClick={() => begin('move', refill.place, { to: place })}>
                  {t('stock.refill.do')}
                </Button>
              )}
            </div>
          )}
        </div>

        {item.colors.length > 1 && (
          <div class="scroll-row -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5" role="group" aria-label={t('stock.color')}>
            {item.colors.map((c) => {
              const marked = item.sizes.some((s) => variantKey(c.id, s) in pieces);
              return (
                <button key={c.id} type="button" data-ripple aria-pressed={c.id === shade.id} onClick={() => (setColor(c.id), haptic(6))} class="state-layer press-morph inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-outline-variant pr-4 pl-3 text-label-l font-medium whitespace-nowrap text-on-surface-variant transition-colors duration-(--duration-effects) aria-pressed:border-on-surface aria-pressed:bg-surface-container-low aria-pressed:text-on-surface">
                  <svg viewBox="0 0 20 20" class="size-5" aria-hidden="true">
                    <circle cx="10" cy="10" r="9.25" fill={c.hex} stroke="currentColor" stroke-opacity="0.35" />
                  </svg>
                  <span class="first-letter:uppercase">{c.label}</span>
                  {marked && <span role="img" aria-label={t('stock.marked')} class="size-2 animate-pop-in rounded-full bg-brand" />}
                </button>
              );
            })}
          </div>
        )}

        <ul key={shade.id} class="grid grid-cols-[repeat(auto-fill,minmax(8.25rem,1fr))] gap-2.5 sm:gap-3 @3xl:grid-cols-[repeat(auto-fill,minmax(var(--tile),1fr))]" style={{ '--tile': [7, 8].includes(item.sizes.length) ? '12rem' : '9rem' }} aria-label={[shade.label, t('stock.sizes')].join(', ')}>
          {shelves.map(({ v, size, left, sold, by, now, shelf }, i) => {
            const level = levelOf(now);
            const label = nameOf(v);
            const value = way === 'counted' ? (numbers[v] ?? shelf) : (numbers[v] ?? 0);
            // Fewer are there than customers have already bought.
            const short = way === 'counted' && v in numbers && numbers[v]! < sold;
            return (
              <li key={v} class="flex min-w-0 animate-rise-in flex-col gap-2 rounded-[1.25rem] bg-surface-container-low p-2.5" style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}>
                <Shelf hex={shade.hex} sold={sold} left={Math.min(left ?? 0, now ?? 0)} added={Math.max(0, (now ?? 0) - (left ?? 0))} missing={Math.max(0, (left ?? 0) - (now ?? 0))} fullest={fullest} open={now === undefined} />
                <span class="flex min-h-10 flex-col px-1">
                  <span class="flex items-baseline justify-between gap-2">
                    <span class="font-display text-title-l leading-tight whitespace-nowrap lining-nums">{sizeOf(size)}</span>
                    {by !== 0 && <span class="animate-pop-in text-label-l font-medium text-brand tabular-nums">{new Intl.NumberFormat(i18n.intl, { signDisplay: 'always' }).format((now ?? 0) - (left ?? 0))}</span>}
                  </span>
                  <span class="flex items-center gap-1.5 text-label-m text-on-surface-variant tabular-nums">
                    <span aria-hidden="true" class="lux-dot shrink-0" data-level={level} />
                    {level === 'open' ? t('stock.level.open') : level === 'gone' ? t(several ? 'stock.level.none' : 'stock.level.gone') : t(places.find((p) => p.id === place)?.sends === false ? 'stock.kept' : 'stock.left', { count: now! })}
                  </span>
                  {!!item.asked?.[v] && (
                    <span class="flex items-center gap-1 text-label-m font-medium tabular-nums">
                      <SvgIcon name="notifications-active-rounded" class="size-3.5 shrink-0 text-brand" />
                      {t('stock.asked', { count: item.asked[v] })}
                    </span>
                  )}
                  {(sold > 0 || short) && <span class={`text-label-m tabular-nums ${short ? 'font-medium text-error' : 'text-on-surface-variant'}`}>{t(short ? 'stock.short' : 'stock.sold', { count: sold })}</span>}
                </span>
                <span class="mt-auto grid">
                  <QuantityStepper
                    value={value}
                    min={0}
                    max={way === 'move' ? (left ?? 0) : way === 'arrived' ? most - (left ?? 0) : most}
                    disabled={way === 'move' && !left}
                    onChange={(n) => type({ [v]: way !== 'counted' && n === 0 ? undefined : n })}
                    onType={(n) => type({ [v]: n })}
                    label={t(way === 'move' ? 'stock.moveOf' : way === 'arrived' ? 'stock.arrivedOf' : 'stock.countOf', { size: label })}
                    less={t('stock.less')}
                    more={t('stock.more')}
                  />
                </span>
              </li>
            );
          })}
        </ul>

        <div class="flex flex-wrap gap-2 empty:hidden">
          {way === 'arrived' && item.sizes.length > 1 && (
            <button type="button" data-ripple class={quick} onClick={() => (type(Object.fromEntries(shelves.map((s) => [s.v, Math.min(most - (s.left ?? 0), (numbers[s.v] ?? 0) + 1)]))), haptic(6))}>
              <SvgIcon name="add-rounded" class="size-5" />
              {t('stock.each')}
            </button>
          )}
          {way === 'move' && hasSome && (
            <button type="button" data-ripple class={quick} onClick={() => (type(Object.fromEntries(variants.flatMap((v) => ((here.left[v] ?? 0) > 0 ? [[v, here.left[v]!]] : [])))), haptic(6))}>
              <SvgIcon name="trolley-outline-rounded" class="size-5" />
              {t('stock.move.all')}
            </button>
          )}
          {way === 'counted' && uncounted.length > 0 && changes > 0 && (
            <button type="button" data-ripple class={`${quick} animate-rise-in`} onClick={() => (type(Object.fromEntries(uncounted.map((v) => [v, 0]))), haptic(6))}>
              <SvgIcon name="playlist-add-check-rounded" class="size-5" />
              {t('stock.rest', { count: uncounted.length })}
            </button>
          )}
        </div>

        {peopleIn(item.asked) > 0 && (
          <p key={String(told > 0)} class={`flex animate-rise-in items-start gap-3 rounded-2xl p-3.5 text-body-m ${told ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-low'}`} aria-live="polite">
            <SvgIcon name={told ? 'notifications-active-rounded' : 'notifications-outline-rounded'} class={`size-5 shrink-0 ${told ? 'lux-bell' : 'text-brand'}`} />
            {t(told ? 'stock.asked.told' : 'stock.asked.text', { count: told || peopleIn(item.asked) })}
          </p>
        )}

        {/* It stays within reach while going through the sizes. */}
        {changes > 0 && (
          <div class="sticky bottom-3 z-30 flex animate-rise-in items-center justify-between gap-2 rounded-full bg-inverse-surface p-1.5 text-inverse-on-surface shadow-lg max-sm:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] sm:ml-auto sm:w-fit sm:gap-6">
            <button type="button" data-ripple onClick={clear} class="state-layer press-morph h-11 rounded-full px-4 text-label-l font-medium">
              {t('stock.undo')}
            </button>
            <button type="submit" data-ripple disabled={!!busy} class="state-layer press-morph inline-flex h-11 min-w-0 items-center rounded-full bg-inverse-primary px-5 text-label-l font-medium text-on-primary-container disabled:opacity-60">
              {way === 'counted' ? t('stock.save.counted') : t(way === 'move' ? 'stock.save.move' : 'stock.save.arrived', { count: adding })}
            </button>
          </div>
        )}
      </form>

      <section class="flex flex-col gap-3">
        <h3 class={`${LABEL} px-1 pt-1 text-on-surface-variant`}>{t('products.history')}</h3>
        {item.changes.length === 0 && <p class="rounded-[1.25rem] border border-dashed border-outline-variant p-4 text-body-m text-on-surface-variant sm:p-5">{t('stock.history.none')}</p>}
        <ol class="flex flex-col gap-2.5">
          {item.changes.map((c, i) => (
            <Change key={`${c.at} ${c.pieces?.[0]?.variant}`} change={c} index={i} nameOf={nameOf} by={`${t('admin.by', { name: c.by })} · ${date(c.at, true)}`} where={several || c.from ? (c.from ? t('stock.log.way', { from: placeName(c.from), to: placeName(c.to) }) : c.what === 'stop' ? '' : placeName(c.place)) : ''} i18n={i18n} />
          ))}
        </ol>
      </section>

      {!fresh && !mine && (
        <section class="rounded-[1.25rem] border border-outline-variant/60 px-4 py-3 sm:px-5">
          <AskFirst label={t('stock.stop')} question={t('stock.stop.sure')} keep={t('stock.stop.no')} yes={t('stock.stop.yes')} busy={busy === 'stop'} onYes={() => void run({ do: 'stop', id: item.id, rev: item.rev })} />
        </section>
      )}
    </article>
  );
}

/** One change: what it was, who made it, and what it did to each size. */
function Change({ change, index, nameOf, by, where, i18n: { t } }: { change: StockChange; index: number; nameOf: (variant: string) => string; by: string; where: string; i18n: I18n }) {
  const [all, setAll] = useState(false);
  const lines = change.pieces ?? [];
  return (
    <li class="flex animate-rise-in gap-4 rounded-2xl border border-outline-variant/60 p-3.5" style={{ animationDelay: `${Math.min(index, 6) * 40}ms` }}>
      <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
        <SvgIcon name={LOG_ICONS[change.what]} class="size-5" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col">
        <span class="text-body-l">{['arrived', 'move', 'here'].includes(change.what) ? t(`stock.log.${change.what}`, { count: Math.abs(netOf(change)) }) : t(`stock.log.${change.what}`)}</span>
        {where && <span class="text-body-m text-on-surface-variant">{where}</span>}
        <span class="text-label-m text-on-surface-variant">{by}</span>
        {change.missing && <span class="pt-1 text-body-m font-medium text-error">{t('stock.log.missing', { count: piecesIn(change.missing) })}</span>}
        {lines.length > 0 && (
          <ul class="flex flex-wrap gap-1.5 pt-2.5">
            {(all ? lines : lines.slice(0, FEW)).map((p) => (
              <li key={p.variant} class="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-container-low px-3 text-label-m whitespace-nowrap tabular-nums">
                <span class="font-medium first-letter:uppercase">{nameOf(p.variant)}</span>
                <span class="text-on-surface-variant">{p.was === undefined ? p.now : t('stock.log.line', { was: p.was, now: p.now })}</span>
              </li>
            ))}
            {!all && lines.length > FEW && (
              <li>
                <button type="button" onClick={() => setAll(true)} class="state-layer inline-flex h-7 items-center rounded-full px-3 text-label-m font-medium underline underline-offset-4">
                  {t('stock.log.more', { count: lines.length - FEW })}
                </button>
              </li>
            )}
          </ul>
        )}
      </div>
    </li>
  );
}
