// The stock of one product: a shelf for each size of a colour, where someone
// adds what arrived or types what they count (src/lib/stockroom.ts), and
// everything that was changed about it. The numbers are kept while they look
// at another product, until they are saved.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { variantKey } from '@/lib/inventory';
import type { ProductFacts } from '@/lib/products';
import { after, levelOf, most, netOf, onShelf, piecesOf, standOf, variantsOf, type ShopStock, type StockAction, type StockChange, type Way } from '@/lib/stockroom';
import { haptic } from './fields';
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
export interface Typed {
  way: Way;
  rev?: string;
  numbers: Record<string, number>;
}

const LOG_ICONS = { arrived: 'local-shipping-outline-rounded', counted: 'playlist-add-check-rounded', stop: 'all-inclusive' } as const;
/** As many sizes of a change as are shown before the rest is asked for. */
const FEW = 5;

interface Props {
  item: StockItem;
  department: string;
  typed?: Typed;
  onTyped: (typed: Typed | undefined) => void;
  i18n: I18n;
  act: (action: StockAction) => Promise<ShopStock>;
  onBack?: () => void;
  /** The next one that was never counted, while going through them. */
  next?: { name: string; go: () => void };
}

export function StockPanel({ item, department, typed, onTyped, i18n, act, onBack, next }: Props) {
  const { t, has, date } = i18n;
  const stand = standOf(item);
  /** Nothing of it is counted, so there is nothing to add to yet. */
  const fresh = stand.level === 'open';
  const way: Way = fresh ? 'counted' : (typed?.way ?? 'arrived');
  const numbers = typed?.way === way ? typed.numbers : {};
  const [color, setColor] = useState(() => item.colors.find((c) => item.sizes.some((s) => levelOf(item.left[variantKey(c.id, s)]) !== 'fine'))?.id ?? item.colors[0]!.id);
  const [busy, setBusy] = useState<StockAction['do']>();
  const [done, setDone] = useState<StockChange['what']>();
  const [error, setError] = useState('');
  const head = useRef<HTMLElement>(null);

  const shade = item.colors.find((c) => c.id === color) ?? item.colors[0]!;
  const pieces = piecesOf(way, numbers, item);
  const changes = Object.keys(pieces).length;
  const adding = Object.values(pieces).reduce((n, x) => n + x, 0);
  const sizeOf = (size: string) => (has(`size.${size}`) ? t(`size.${size}`) : size);
  const nameOf = (variant: string) => {
    const [c, s] = variant.split('|') as [string, string];
    const label = item.colors.find((x) => x.id === c)?.label ?? c;
    return item.colors.length > 1 || s === 'one-size' ? [label, ...(s === 'one-size' ? [] : [sizeOf(s)])].join(' ') : sizeOf(s);
  };

  /** Back to nothing typed, still adding or counting as before. */
  const clear = () => onTyped(way === 'counted' ? { way, rev: item.rev, numbers: {} } : undefined);
  const type = (to: Record<string, number | undefined>) => {
    const all = Object.fromEntries(Object.entries({ ...numbers, ...to }).filter((x): x is [string, number] => x[1] !== undefined));
    setDone(undefined);
    setError('');
    // Someone else's change in the meantime is to be noticed, so what these were typed over is kept with them.
    if (!Object.keys(all).length) return clear();
    onTyped({ way, rev: Object.keys(numbers).length ? typed!.rev : item.rev, numbers: all });
  };
  const run = async (action: StockAction) => {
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
    const left = item.left[v];
    const sold = item.waiting[v] ?? 0;
    const by = pieces[v] ?? 0;
    return { v, size, left, sold, by, now: v in pieces ? after(left, by) : left, shelf: onShelf(item, v) };
  });
  const fullest = Math.max(...shelves.map((s) => s.sold + Math.max(s.left ?? 0, s.now ?? 0)), 1);
  const uncounted = variantsOf(item).filter((v) => item.left[v] === undefined && !(v in numbers));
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

      <form
        class="flex flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-3.5 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (changes && !busy) void run({ do: way, id: item.id, rev: typed?.rev, pieces });
        }}
      >
        <div class="flex flex-col gap-3">
          {!fresh && (
            <Segments
              value={way}
              label={t('stock.way')}
              options={(['arrived', 'counted'] as const).map((id) => ({ id, label: t(`stock.${id}`) }))}
              onChange={(id) => (setDone(undefined), onTyped({ way: id, rev: item.rev, numbers: {} }))}
            />
          )}
          <p class="max-w-prose text-body-m text-on-surface-variant">{t(fresh ? 'stock.open.hint' : `stock.${way}.hint`)}</p>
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
            const value = way === 'arrived' ? (numbers[v] ?? 0) : (numbers[v] ?? shelf);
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
                    {level === 'open' ? t('stock.level.open') : level === 'gone' ? t('stock.level.gone') : t('stock.left', { count: now! })}
                  </span>
                  {(sold > 0 || short) && <span class={`text-label-m tabular-nums ${short ? 'font-medium text-error' : 'text-on-surface-variant'}`}>{t(short ? 'stock.short' : 'stock.sold', { count: sold })}</span>}
                </span>
                <span class="mt-auto grid">
                  <QuantityStepper
                    value={value}
                    min={0}
                    max={way === 'arrived' ? most - (left ?? 0) : most}
                    onChange={(n) => type({ [v]: way === 'arrived' && n === 0 ? undefined : n })}
                    onType={(n) => type({ [v]: n })}
                    label={t(way === 'arrived' ? 'stock.arrivedOf' : 'stock.countOf', { size: label })}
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
          {way === 'counted' && uncounted.length > 0 && changes > 0 && (
            <button type="button" data-ripple class={`${quick} animate-rise-in`} onClick={() => (type(Object.fromEntries(uncounted.map((v) => [v, 0]))), haptic(6))}>
              <SvgIcon name="playlist-add-check-rounded" class="size-5" />
              {t('stock.rest', { count: uncounted.length })}
            </button>
          )}
        </div>

        {/* It stays within reach while going through the sizes. */}
        {changes > 0 && (
          <div class="sticky bottom-3 z-30 flex animate-rise-in items-center justify-between gap-2 rounded-full bg-inverse-surface p-1.5 text-inverse-on-surface shadow-lg max-sm:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] sm:ml-auto sm:w-fit sm:gap-6">
            <button type="button" data-ripple onClick={clear} class="state-layer press-morph h-11 rounded-full px-4 text-label-l font-medium">
              {t('stock.undo')}
            </button>
            <button type="submit" data-ripple disabled={!!busy} class="state-layer press-morph inline-flex h-11 min-w-0 items-center rounded-full bg-inverse-primary px-5 text-label-l font-medium text-on-primary-container disabled:opacity-60">
              {way === 'arrived' ? t('stock.save.arrived', { count: adding }) : t('stock.save.counted')}
            </button>
          </div>
        )}
      </form>

      <section class="flex flex-col gap-3">
        <h3 class={`${LABEL} px-1 pt-1 text-on-surface-variant`}>{t('products.history')}</h3>
        {item.changes.length === 0 && <p class="rounded-[1.25rem] border border-dashed border-outline-variant p-4 text-body-m text-on-surface-variant sm:p-5">{t('stock.history.none')}</p>}
        <ol class="flex flex-col gap-2.5">
          {item.changes.map((c, i) => (
            <Change key={`${c.at} ${c.pieces?.[0]?.variant}`} change={c} index={i} nameOf={nameOf} by={`${t('admin.by', { name: c.by })} · ${date(c.at, true)}`} i18n={i18n} />
          ))}
        </ol>
      </section>

      {!fresh && (
        <section class="rounded-[1.25rem] border border-outline-variant/60 px-4 py-3 sm:px-5">
          <AskFirst label={t('stock.stop')} question={t('stock.stop.sure')} keep={t('stock.stop.no')} yes={t('stock.stop.yes')} busy={busy === 'stop'} onYes={() => void run({ do: 'stop', id: item.id, rev: item.rev })} />
        </section>
      )}
    </article>
  );
}

/** One change: what it was, who made it, and what it did to each size. */
function Change({ change, index, nameOf, by, i18n: { t } }: { change: StockChange; index: number; nameOf: (variant: string) => string; by: string; i18n: I18n }) {
  const [all, setAll] = useState(false);
  const lines = change.pieces ?? [];
  return (
    <li class="flex animate-rise-in gap-4 rounded-2xl border border-outline-variant/60 p-3.5" style={{ animationDelay: `${Math.min(index, 6) * 40}ms` }}>
      <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
        <SvgIcon name={LOG_ICONS[change.what]} class="size-5" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col">
        <span class="text-body-l">{change.what === 'arrived' ? t('stock.log.arrived', { count: netOf(change) }) : t(`stock.log.${change.what}`)}</span>
        <span class="text-label-m text-on-surface-variant">{by}</span>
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
