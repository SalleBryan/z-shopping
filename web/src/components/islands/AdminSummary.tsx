// The daily summary, for those who may see what the shop earns: each day's
// sales and profit, the cash couriers still have, what runs low, and the
// products nobody said the cost of. The rules are in src/lib/summary.ts.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { createI18n, type I18n } from '@/lib/i18n';
import type { Department, Photo } from '@/lib/piece-draft';
import type { Places } from '@/lib/places';
import { dayText } from '@/lib/promos';
import { shop } from '@/lib/shop';
import { orderNumber } from '@/lib/site-data';
import { needed } from '@/lib/staff';
import { byNeed, everywhere, inStockList, stockItems, standOf, type ShopStock, type StockFacts } from '@/lib/stockroom';
import { holders, profitOf, rules, usualFor, type CashDue, type Holder, type ShopSummary, type SummaryDay } from '@/lib/summary';
import { whatsApp } from '@/lib/whatsapp';
import { ConsoleHead, Doorstep, Monogram, useDoor, type Inside } from './console-ui';
import { CostForm } from './CostForm';
import { haptic, Reveal } from './fields';
import { EmptyShelf, TAG } from './product-list';
import { LABEL } from './stage';
import { DayBars } from './summary-visuals';
import { SvgIcon } from './SvgIcon';
import { Button, Notice, Spinner, ToolButton, useCountUp, useDone } from './ui';

interface Props {
  photos: string[];
  facts: StockFacts[];
  departments: Department[];
  brands: { id: string; label: string }[];
}

const CARD = 'rounded-[1.25rem] border border-outline-variant/60';
const QUIET = 'state-layer press-morph -ml-2.5 inline-flex h-10 items-center gap-1.5 rounded-full pr-3.5 pl-2.5 text-label-l font-medium';
const FIGURE = 'font-display lining-nums tabular-nums';
const TREND = { more: 'trending-up-rounded', less: 'trending-down-rounded', same: 'trending-flat-rounded' } as const;
const NOTHING: Omit<SummaryDay, 'day'> = { orders: 0, cancelled: 0, pieces: 0, sales: 0, costed: 0, cost: 0, best: [] };
/** Amounts here are in cents of the shop's currency. */
const inCents = ({ money }: Pick<I18n, 'money'>) => (cents: number) => money(String(cents / 100), shop.currency);

/** A photo in the shop's arch, or its place when there is none. */
const Arch = ({ image }: { image?: string }) => (
  <span class="grid h-16 w-13 shrink-0 place-items-center overflow-hidden rounded-t-full rounded-b-lg bg-surface-container text-on-surface-variant">
    {image ? <img src={image} alt="" width={52} height={64} loading="lazy" class="size-full object-cover" /> : <SvgIcon name="image-outline-rounded" class="size-6" />}
  </span>
);

/** What will be somewhere that has nothing now. */
const Quiet = ({ icon, title, text }: { icon: Parameters<typeof SvgIcon>[0]['name']; title: string; text: string }) => (
  <div class="flex items-start gap-3.5 rounded-[1.25rem] border border-dashed border-outline-variant p-4">
    <SvgIcon name={icon} class="mt-0.5 size-6 shrink-0 text-brand" />
    <p class="flex min-w-0 flex-col gap-0.5">
      <span class="text-title-s font-medium">{title}</span>
      <span class="text-body-m text-on-surface-variant">{text}</span>
    </p>
  </div>
);

/** The day in a few lines, to send to a partner or keep. */
function dayInWords(day: SummaryDay, now: ShopSummary, { t, l, intl, money }: I18n) {
  const amount = inCents({ money });
  const { profit } = profitOf(day);
  const cash = holders(now.cash);
  return [
    `${shop.name}, ${dayText(intl, day.day, { weekday: 'long', day: 'numeric', month: 'long' })}`,
    t('summary.share.sales', { amount: amount(day.sales) }),
    `${t('summary.orders', { count: day.orders })}, ${t('summary.pieces', { count: day.pieces })}`,
    ...(profit === undefined ? [] : [t('summary.share.profit', { amount: amount(profit) })]),
    ...(day.best[0] ? [t('summary.share.best', { name: l(day.best[0].name) })] : []),
    ...(day.day === now.today ? cash.map((h) => t('summary.share.cash', { name: h.who ?? t('summary.cash.someone'), amount: money(String(h.amount), h.currency) })) : []),
  ].join('\n');
}

/** The day that is looked at, on the warm stage, over the days it can be compared with. */
function DayStage({ day, now, onPick, i18n }: { day: SummaryDay; now: ShopSummary; onPick: (day: string) => void; i18n: I18n }) {
  const { t, intl } = i18n;
  const amount = inCents(i18n);
  const [copied, flash] = useDone();
  const counted = useCountUp(Math.floor(day.sales / 100));
  const usual = usualFor(now.days, day.day, now.today);
  const isToday = day.day === now.today;
  const said = dayInWords(day, now, i18n);
  const last = now.days.slice(-rules.chart);
  const { profit } = profitOf(...last);
  return (
    <section class="lux-banner @container relative isolate flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.75rem] p-5 sm:p-6">
      <div aria-hidden="true" class="absolute inset-0 -z-10 overflow-clip rounded-[inherit]">
        <div class="lux-banner-glow absolute -inset-1/4" />
      </div>
      <div class="flex items-start justify-between gap-4">
        <h2 class="flex min-w-0 flex-col gap-1" aria-live="polite">
          <span class={`${LABEL} text-on-surface-variant`}>{isToday ? t('summary.today') : dayText(intl, day.day, { weekday: 'long' })}</span>
          <span class="font-display text-title-l first-letter:uppercase">{dayText(intl, day.day)}</span>
        </h2>
        {day.orders > 0 && (
          <span class="flex shrink-0 items-center gap-2">
            <a href={whatsApp(said)} target="_blank" rel="noopener noreferrer" data-ripple aria-label={t('summary.send')} data-tooltip={t('summary.send')} class="state-layer press-morph inline-flex h-10 items-center gap-2 rounded-full bg-inverse-surface px-4 text-label-l font-medium text-inverse-on-surface max-sm:w-10 max-sm:justify-center max-sm:px-0">
              <SvgIcon name="whatsapp" class="size-5" />
              <span class="max-sm:hidden">{t('summary.send.short')}</span>
            </a>
            <ToolButton icon="content-copy-outline-rounded" label={t('summary.copy')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(said)} />
          </span>
        )}
      </div>
      <div class="grid items-end gap-x-8 gap-y-5 @2xl:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <div class="flex min-w-0 flex-col items-start gap-3">
          <p class="flex flex-col">
            <span class="text-body-m text-on-surface-variant" data-tooltip={t('summary.salesTip')}>
              {t('summary.sales')}
            </span>
            <span class={`${FIGURE} text-display-m leading-tight whitespace-nowrap max-[23rem]:text-display-s`}>{counted * 100 === day.sales - (day.sales % 100) ? amount(day.sales) : amount(counted * 100)}</span>
          </p>
          {usual?.than && (
            <span key={`${day.day}${usual.than}`} class={`${TAG} h-8 animate-pop-in px-3 ${usual.than === 'more' ? 'bg-inverse-surface text-inverse-on-surface' : 'bg-surface text-on-surface ring-1 ring-brand/30'}`} data-tooltip={t('summary.thanTip', { amount: amount(usual.sales), share: new Intl.NumberFormat(intl, { style: 'percent' }).format(rules.usual.by) })}>
              <SvgIcon name={TREND[usual.than]} class="size-4.5" />
              {t(`summary.than.${usual.than}`)}
            </span>
          )}
          {!day.orders && (
            <p class="text-body-m text-on-surface-variant">{t(isToday ? 'summary.noneToday' : 'summary.noneThen')}</p>
          )}
          {!day.orders && isToday && (
            <Button type="button" variant="tonal" class="rounded-full" onClick={() => void navigator.clipboard?.writeText(shop.url).then(flash)}>
              {t(copied ? 'admin.copied' : 'admin.copyShop')}
            </Button>
          )}
        </div>
        <DayBars days={now.days} today={now.today} at={day.day} usual={usualFor(now.days, now.today, now.today)?.sales} amount={amount} onPick={onPick} i18n={i18n} />
      </div>
      {last.length > 1 && (
        <p class="border-t border-on-surface/12 pt-3 text-body-m tabular-nums">
          {t('summary.over', { days: last.length, sales: amount(last.reduce((n, d) => n + d.sales, 0)) })}
          {profit !== undefined && <> {t(profit < 0 ? 'summary.over.lost' : 'summary.over.earned', { amount: amount(Math.abs(profit)) })}</>}
        </p>
      )}
    </section>
  );
}

function Fact({ icon, label, value, note, tip, delay }: { icon: Parameters<typeof SvgIcon>[0]['name']; label: string; value: string; note?: string; tip?: string; delay: number }) {
  return (
    <div class={`${CARD} flex min-w-0 animate-rise-in items-center gap-4 p-4`} style={{ animationDelay: `${delay}ms` }} data-tooltip={tip}>
      <span class="grid size-11 shrink-0 place-items-center rounded-full bg-secondary-container text-on-secondary-container">
        <SvgIcon name={icon} class="size-6" />
      </span>
      <p class="flex min-w-0 flex-col">
        <span class="text-body-m text-on-surface-variant">{label}</span>
        <span class={`${FIGURE} text-headline-s leading-snug`}>{value}</span>
        {note && <span class="text-body-m text-on-surface-variant">{note}</span>}
      </p>
    </div>
  );
}

/** One person's cash: all of it at once, or order by order. */
function Pouch({ holder, may, index, i18n, onIn }: { holder: Holder; may: boolean; index: number; i18n: I18n; onIn: (orders: CashDue[]) => Promise<void> }) {
  const { t, money, ago, href } = i18n;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState('');
  const { who, carrier, orders, late } = holder;
  const amount = (n: string | number) => money(String(n), holder.currency);
  const name = who ?? t('summary.cash.someone');
  const take = async (which: string, some: CashDue[]) => {
    setBusy(which);
    await onIn(some);
    setBusy('');
  };
  return (
    <li class={`${CARD} flex animate-rise-in flex-col gap-3 p-4`} style={{ animationDelay: `${index * 60}ms` }}>
      <div class="flex items-start gap-3.5">
        {carrier || !who ? (
          <span class="grid size-11 shrink-0 place-items-center rounded-full bg-secondary-container text-on-secondary-container">
            <SvgIcon name={carrier ? 'local-shipping-outline-rounded' : 'two-wheeler-outline-rounded'} class="size-6" />
          </span>
        ) : (
          <Monogram name={who} />
        )}
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <p class="flex flex-wrap items-baseline justify-between gap-x-3">
            <span class="min-w-0 text-title-m font-medium wrap-anywhere">{name}</span>
            <span class={`${FIGURE} text-title-l whitespace-nowrap`}>{amount(holder.amount)}</span>
          </p>
          <p class="text-body-m text-on-surface-variant">{t('summary.cash.since', { count: orders.length, ago: ago(orders[0]!.since) })}</p>
          {late !== undefined && (
            <span class={`${TAG} mt-1 w-fit bg-error-container text-on-error-container`} data-tooltip={t('summary.cash.lateTip', { count: rules.cashOld })}>
              <SvgIcon name="schedule-outline-rounded" class="size-4" />
              {t('summary.cash.late')}
            </span>
          )}
        </div>
      </div>
      <Reveal open={open && orders.length > 1} class={open && orders.length > 1 ? '' : '-mb-3'}>
        <ul class="flex flex-col gap-2">
          {orders.map((o) => (
            <li key={o.orderId} class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl bg-surface-container-low py-2 pr-2 pl-3.5">
              <a href={href(`/admin/?id=${encodeURIComponent(o.orderId)}`)} class="flex min-w-0 flex-col text-body-m">
                <span class="font-medium underline underline-offset-4">{t('order.title', { id: orderNumber(o.orderId) })}</span>
                <span class="text-on-surface-variant tabular-nums">{amount(o.amount)}</span>
              </a>
              {may && (
                <Button type="button" variant="text" class="rounded-full" busy={busy === o.orderId} disabled={!!busy} onClick={() => void take(o.orderId, [o])}>
                  {t('summary.cash.one')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Reveal>
      <div>
        <Reveal open={!asking}>
          <div class="flex flex-wrap items-center justify-between gap-2">
            {orders.length > 1 ? (
              <button type="button" data-ripple aria-expanded={open} onClick={() => (setOpen(!open), haptic(6))} class={QUIET}>
                <SvgIcon name="expand-more-rounded" class={`size-5 transition-[rotate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open ? 'rotate-180' : ''}`} />
                {t(open ? 'summary.cash.close' : 'summary.cash.open')}
              </button>
            ) : (
              <a href={href(`/admin/?id=${encodeURIComponent(orders[0]!.orderId)}`)} data-ripple class={QUIET}>
                <SvgIcon name="package-2-outline-rounded" class="size-5" />
                {orderNumber(orders[0]!.orderId)}
              </a>
            )}
            {may && (
              <Button type="button" variant="tonal" class="h-10! rounded-full px-4!" disabled={!!busy} onClick={() => (setAsking(true), haptic(6))}>
                {t(orders.length > 1 ? 'summary.cash.all' : 'admin.cashIn')}
              </Button>
            )}
          </div>
        </Reveal>
        <Reveal open={asking}>
          <div class="flex flex-col gap-3">
            <p class="text-body-m font-medium">{t('summary.cash.sure', { amount: amount(holder.amount), name })}</p>
            <span class="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="text" class="rounded-full" onClick={() => setAsking(false)}>
                {t('admin.notYet')}
              </Button>
              <Button type="button" variant="inverse" class="rounded-full" busy={busy === 'all'} onClick={() => void take('all', orders).then(() => setAsking(false))}>
                {t('summary.cash.yes')}
              </Button>
            </span>
          </div>
        </Reveal>
      </div>
    </li>
  );
}

function SummaryPage({ visit, i18n, photos, facts, departments, brands, onLost }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  const { t, l, locale, href, money } = i18n;
  const { api, here } = visit;
  const amount = inCents(i18n);
  const counts = here.can.includes('stock.edit');
  const prices = here.can.includes('products.edit');
  const [now, setNow] = useState<ShopSummary>();
  const [stock, setStock] = useState<{ rows: ShopStock[]; places: Places; sent: Record<string, string> }>();
  const [files, setFiles] = useState<Record<string, string>>({});
  const [at, setAt] = useState<string>();
  const [error, setError] = useState('');
  /** Said after cash was confirmed, until something else is done. */
  const [received, setReceived] = useState('');
  const [costing, setCosting] = useState<string>();
  const built = useMemo(() => new Map(facts.map((f) => [f.id, f])), [facts]);

  const lost = (e: unknown) => e instanceof AccountError && ['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(e.key) && onLost();
  const load = async (quiet = false) => {
    // The stock is an extra here: without it the page still has its day.
    if (counts) void api.stock().then(({ stock: rows, places, photos: sent }) => setStock({ rows, places, sent }), () => undefined);
    try {
      setNow(await api.summary());
      if (!quiet) setError('');
    } catch (e) {
      lost(e);
      if (!quiet) setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
    }
  };
  useEffect(() => {
    void load();
    if (counts) void fetch('/product-photos.json').then((r) => r.json()).then(setFiles, () => undefined);
    // Orders come in all day: look again when someone comes back to the page.
    const look = () => void (document.hidden || load(true));
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  const sold = now?.sold;
  const low = useMemo(() => {
    if (!stock) return undefined;
    const see = (p: Photo) => (p.photo ? stock.sent[p.photo] : files[p.src ?? '']);
    return stockItems(stock.rows, facts, { departments, brands, locale, l, see })
      .map((x) => ({ ...x, ...everywhere(x, stock.places.list) }))
      .filter((x) => inStockList(x, 'low') || inStockList(x, 'gone'))
      // What customers buy first, then what lacks the most.
      .sort((a, b) => (sold?.[b.id] ?? 0) - (sold?.[a.id] ?? 0) || byNeed(a, b));
  }, [stock, files, facts, sold]);

  if (!now)
    return error ? (
      <div class="flex flex-col items-start gap-3 pt-4">
        <Notice tone="error">{error}</Notice>
        <Button type="button" variant="tonal" class="rounded-full" onClick={() => void load()}>
          {t('courier.retry')}
        </Button>
      </div>
    ) : (
      <Spinner label={t('common.loading')} />
    );

  const chosen = at ?? now.today;
  const day = now.days.find((d) => d.day === chosen) ?? { day: chosen, ...NOTHING };
  const { known, profit } = profitOf(day);
  const cash = holders(now.cash);
  const owed = [...new Set(cash.map((h) => h.currency))].map((currency) => money(String(cash.filter((h) => h.currency === currency).reduce((n, h) => n + h.amount, 0)), currency));
  const may = here.can.includes(needed({ do: 'cash' }, true));

  const cashIn = async (orders: CashDue[]) => {
    setError('');
    setReceived('');
    const done: CashDue[] = [];
    try {
      for (const o of orders) {
        await api.orders.act({ orderId: o.orderId, userId: o.customer }, { do: 'cash' });
        done.push(o);
      }
      haptic([10, 40, 10]);
    } catch (e) {
      lost(e);
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      haptic([30, 40, 30]);
    }
    if (done.length) setReceived(t('summary.cash.in', { amount: money(String(done.reduce((n, o) => n + Number(o.amount), 0)), done[0]!.currency) }));
    setNow((all) => all && { ...all, cash: all.cash.filter((c) => !done.some((o) => o.orderId === c.orderId)) });
    if (done.length < orders.length) void load(true);
  };

  const heading = (text: string, more?: string) => (
    <h2 class="flex items-baseline justify-between gap-3 px-1">
      <span class={`${LABEL} text-on-surface-variant`}>{text}</span>
      {more && <span class={`${FIGURE} text-title-m whitespace-nowrap`}>{more}</span>}
    </h2>
  );
  const lowest = low && (
    <section class="flex flex-col gap-3">
      {heading(t('summary.low'))}
      {low.length ? (
        <>
          <ul class="flex flex-col gap-2.5">
            {low.slice(0, rules.low).map((x, i) => {
              const { level, at } = standOf(x);
              return (
                <li key={x.id} class="animate-rise-in" style={{ animationDelay: `${i * 50}ms` }}>
                  <a href={href(`/admin/stock/?id=${encodeURIComponent(x.id)}`)} data-ripple class="state-layer press-morph press-card flex items-center gap-3.5 border border-outline-variant/60 p-3">
                    <Arch image={x.image} />
                    <span class="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span class="line-clamp-2 text-title-s font-medium">{x.name}</span>
                      <span class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span class={`${TAG} ${level === 'gone' ? 'bg-error-container text-on-error-container' : 'bg-secondary-container text-on-secondary-container'}`}>{level === 'gone' ? t('summary.low.gone') : at.gone ? t('stock.tag.gone', { count: at.gone, all: x.colors.length * x.sizes.length }) : t('summary.low.few', { count: at.low })}</span>
                        {!!sold?.[x.id] && (
                          <span class="text-label-m text-on-surface-variant" data-tooltip={t('summary.low.soldTip', { days: rules.days })}>
                            {t('summary.low.sold', { count: sold[x.id]! })}
                          </span>
                        )}
                      </span>
                    </span>
                    <SvgIcon name="chevron-right-rounded" class="size-5 shrink-0 text-on-surface-variant" />
                  </a>
                </li>
              );
            })}
          </ul>
          {low.length > rules.low && (
            <a href={href('/admin/stock/?list=low')} data-ripple class="state-layer press-morph inline-flex h-11 w-fit items-center gap-2 self-center rounded-full bg-secondary-container px-5 text-label-l font-medium text-on-secondary-container">
              {t('summary.low.all', { count: low.length })}
            </a>
          )}
        </>
      ) : (
        <Quiet icon="inventory-2-outline-rounded" title={t('summary.low.none')} text={t('summary.low.noneText')} />
      )}
    </section>
  );

  return (
    <div class="flex flex-col gap-4 pt-4">
      <ConsoleHead page="summary" can={here.can} photos={photos} i18n={i18n} />
      {error && <Notice tone="error">{error}</Notice>}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-x-5 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)] lg:grid-rows-[auto_1fr]">
        <div class="flex min-w-0 flex-col gap-3.5 lg:col-start-1 lg:row-start-1">
          {now.days.length ? (
            <>
              <DayStage day={day} now={now} onPick={setAt} i18n={i18n} />
              {(day.orders > 0 || day.cancelled > 0) && (
                <div key={day.day} class="grid grid-cols-[minmax(0,1fr)] gap-3.5 sm:grid-cols-2">
                  <Fact icon="package-2-outline-rounded" label={t('summary.ordered')} value={t('summary.orders', { count: day.orders })} note={[t('summary.pieces', { count: day.pieces }), day.cancelled && t('summary.cancelled', { count: day.cancelled })].filter(Boolean).join(' · ')} tip={t('summary.orderedTip')} delay={60} />
                  {day.sales > 0 &&
                    (profit === undefined ? (
                      <Fact icon="savings-outline-rounded" label={t('summary.profit')} value={t('summary.profit.unknown')} note={t(prices ? 'summary.profit.add' : 'summary.profit.ask')} tip={t('summary.profitTip')} delay={120} />
                    ) : (
                      <Fact icon="savings-outline-rounded" label={t(profit < 0 ? 'summary.loss' : 'summary.profit')} value={amount(Math.abs(profit))} note={known < 1 ? t('summary.profit.part', { share: new Intl.NumberFormat(i18n.intl, { style: 'percent', roundingMode: 'floor' } as Intl.NumberFormatOptions).format(known) }) : t('summary.profit.before')} tip={t('summary.profitTip')} delay={120} />
                    ))}
                </div>
              )}
            </>
          ) : (
            <EmptyShelf icon="finance-rounded" title={t('summary.empty')} text={t('summary.emptyText')} action={t('admin.copyShop')} onAction={() => void navigator.clipboard?.writeText(shop.url)} />
          )}
        </div>
        <div class="flex min-w-0 flex-col gap-6 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <section class="flex flex-col gap-3">
            {heading(t('summary.cash'), owed.join(' + ') || undefined)}
            {received && (
              <p role="status" class="flex animate-rise-in items-center gap-2.5 px-1 text-body-m font-medium">
                <SvgIcon name="check-circle-rounded" class="size-5 shrink-0 text-brand" />
                {received}
              </p>
            )}
            {cash.length ? (
              <ul class="flex flex-col gap-3">
                {cash.map((h, i) => (
                  <Pouch key={h.key} holder={h} may={may} index={i} i18n={i18n} onIn={cashIn} />
                ))}
              </ul>
            ) : (
              <Quiet icon="payments-outline-rounded" title={t('summary.cash.none')} text={t('summary.cash.noneText')} />
            )}
          </section>
          {lowest}
        </div>
        <div class="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-2">
          {day.best.length > 0 && (
            <section class="flex flex-col gap-3">
              {heading(t('summary.best'))}
              <ol key={day.day} class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                {day.best.map((p, i) => (
                  <li key={p.id} class={`${CARD} flex animate-rise-in items-center gap-3.5 p-3`} style={{ animationDelay: `${i * 60}ms` }}>
                    <Arch image={built.get(p.id)?.image} />
                    <span class="flex min-w-0 flex-col gap-0.5">
                      <span class="line-clamp-2 text-title-s font-medium">{built.get(p.id)?.name ?? l(p.name)}</span>
                      <span class="text-body-m text-on-surface-variant tabular-nums">
                        {t('summary.pieces', { count: p.pieces })} · {amount(p.sales)}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {prices && now.uncosted.length > 0 && (
            <section id="costs" class="flex scroll-mt-20 flex-col gap-3">
              {heading(t('summary.costs'))}
              <p class="px-1 text-body-m text-on-surface-variant">{t('summary.costsText')}</p>
              <ul class="flex flex-col gap-3">
                {now.uncosted.map((p) => {
                  const open = costing === p.id;
                  return (
                    <li key={p.id} class={`${CARD} flex flex-col p-3`}>
                      <div class="flex items-center gap-3.5">
                        <Arch image={built.get(p.id)?.image} />
                        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span class="line-clamp-2 text-title-s font-medium">{built.get(p.id)?.name ?? l(p.name)}</span>
                          <span class="text-body-m text-on-surface-variant tabular-nums">{t('summary.sold', { amount: amount(p.sales) })}</span>
                        </span>
                        <Button type="button" variant={open ? 'text' : 'tonal'} class="shrink-0 rounded-full" aria-expanded={open} onClick={() => (setCosting(open ? undefined : p.id), haptic(6))}>
                          {t(open ? 'common.cancel' : 'summary.costs.add')}
                        </Button>
                      </div>
                      <Reveal open={open}>
                        <div class="px-1 pt-4 pb-1">{open && <CostForm id={p.id} i18n={i18n} act={async (action) => {
                          const after = await api.setProduct(action);
                          setCosting(undefined);
                          await load(true);
                          return after;
                        }} />}</div>
                      </Reveal>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AdminSummary({ locale, ...rest }: Props & { locale: string }) {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('summary', i18n);
  return door.state === 'in' ? <SummaryPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
