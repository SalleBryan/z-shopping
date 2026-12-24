// The Stock page's pictures: the shelf of each size, with a box for each piece
// that drops in as it is counted; the small shelves of a product in the list;
// and how the whole shop stands. The looks are in global.css ("The stockroom").
import type { I18n } from '@/lib/i18n';
import { boxesFor, levelOf, lowFrom, standOf, type Level } from '@/lib/stockroom';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { useCountUp } from './ui';

/** `sold` are at the back, tied up for their customers; `added` are not saved yet, and `missing` are taken off by the count. */
export function Shelf({ hex, sold, left, added, missing, fullest, open }: { hex: string; sold: number; left: number; added: number; missing: number; fullest: number; open: boolean }) {
  // Counted from the ground up, so that a box keeps its place while others come and go.
  const all = boxesFor(sold + left + added + missing, fullest);
  const upTo = [sold, sold + left, sold + left + added].map((n) => boxesFor(n, fullest));
  const kind = (i: number) => (i < upTo[0]! ? 'sold' : i < upTo[1]! ? 'left' : i < upTo[2]! ? 'added' : 'missing');
  return (
    <span aria-hidden="true" class="lux-cubby" data-open={open || undefined} style={{ '--hex': hex }}>
      {open && all === 0 && <SvgIcon name="all-inclusive" class="size-6 self-center text-on-surface-variant" />}
      {Array.from({ length: all }, (_, i) => (
        <span key={`${i}${kind(i) === 'added' ? '+' : ''}`} data-kind={kind(i)} style={{ '--i': i }} />
      ))}
    </span>
  );
}

/** One bar for each size, all its colours together. */
export function MiniShelves({ sizes }: { sizes: { size: string; left?: number }[] }) {
  return (
    <span aria-hidden="true" class="lux-mini">
      {sizes.map(({ size, left }) => (
        <span key={size} data-level={levelOf(left)} style={{ '--n': Math.min(1, (left ?? 0) / (lowFrom * 3)) }} />
      ))}
    </span>
  );
}

const ORDER: Level[] = ['fine', 'low', 'gone', 'open'];
/** Every product on sale in one bar, by how its sizes stand. */
export function StockRoom({ stands, place, kept, onPlaces, i18n: { t, intl } }: { stands: ReturnType<typeof standOf>[]; /** The one place it is about, by name. */ place?: string; /** Nothing leaves from it to customers. */ kept?: boolean; /** To say that the shop has another place. */ onPlaces?: () => void; i18n: I18n }) {
  const left = stands.reduce((n, s) => n + s.left, 0);
  const waiting = stands.reduce((n, s) => n + s.waiting, 0);
  const shown = useCountUp(left);
  const of = (level: Level) => stands.filter((s) => s.level === level).length;
  const number = (n: number) => new Intl.NumberFormat(intl).format(n);
  if (!stands.length) return null;
  const elsewhere = onPlaces && (
    <button type="button" data-ripple onClick={onPlaces} class="state-layer press-morph -mb-1 -ml-3 inline-flex min-h-10 w-fit items-center gap-2 rounded-full px-3 text-left text-label-l font-medium">
      <SvgIcon name="warehouse-outline-rounded" class="size-5 shrink-0 text-brand" />
      {t('places.invite')}
    </button>
  );
  // A shop that has not begun reads how to.
  if (of('open') === stands.length)
    return (
      <section class="lux-banner relative isolate flex shrink-0 flex-col gap-1.5 overflow-clip rounded-[1.25rem] p-4 sm:p-5">
        <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
        <h2 class="font-display text-title-l">{t('stock.start')}</h2>
        <p class="text-body-m text-on-surface-variant">{t('stock.start.text')}</p>
        {elsewhere}
      </section>
    );
  return (
    <section class="lux-banner relative isolate flex shrink-0 flex-col gap-3 overflow-clip rounded-[1.25rem] p-4 sm:p-5">
      <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
      {place && <span class={`${LABEL} -mb-2 text-brand`}>{place}</span>}
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <span class="font-display text-headline-m leading-none lining-nums tabular-nums">{number(shown)}</span>
        <h2 class={`${LABEL} text-on-surface-variant`}>{t(kept ? 'stock.totalKept' : 'stock.total', { count: left })}</h2>
      </div>
      <span aria-hidden="true" class="lux-stock-bar" data-tooltip={t('stock.bar', { low: lowFrom })}>
        {ORDER.map((level) => of(level) > 0 && <span key={level} data-level={level} style={{ flexGrow: of(level) }} />)}
      </span>
      <ul class="flex flex-wrap gap-x-4 gap-y-1.5 text-label-l">
        {ORDER.map(
          (level) =>
            of(level) > 0 && (
              <li key={level} class="flex items-center gap-1.5 whitespace-nowrap">
                <span aria-hidden="true" class="lux-dot" data-level={level} />
                <span class="tabular-nums">{t(`stock.kind.${level}`, { count: of(level) })}</span>
              </li>
            ),
        )}
      </ul>
      {waiting > 0 && <p class="text-body-m text-on-surface-variant">{t('stock.waiting', { count: waiting })}</p>}
      {elsewhere}
    </section>
  );
}
