// One order: a dark status panel (number, where it is, when it should arrive,
// tracking), then the pieces with "Buy again", the money, delivery details
// and every step with its time.
import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { accountBackend, AccountError, type AccountBackend, type Order, type OrderLine } from '@/lib/account';
import { deliveryEstimate, isLate } from '@/lib/delivery';
import { createI18n, type I18n } from '@/lib/i18n';
import { variantStock, type Availability } from '@/lib/inventory';
import { priceNow } from '@/stores/offers';
import { receiptOf } from '@/lib/receipt';
import type { ReorderFacts } from '@/lib/reorder';
import { orderMethod } from '@/lib/delivery-areas';
import { orderStatuses, orderSteps, statusById } from '@/lib/site-data';
import { guestRule } from '@/lib/payments';
import { addToCart, MAX_QUANTITY } from '@/stores/cart';
import { guestKey, keepGuestOrder, readLink } from '@/stores/guest-orders';
import { haptic } from './fields';
import { StatusBadge, StatusTimeline, orderNumber, statusNote, type StatusIcons } from './orders-ui';
import { addressText } from './address-form';
import { CancelCard } from './CancelCard';
import { HandoverCode } from './HandoverCode';
import { KeepLink } from './KeepLink';
import { PaymentPanel } from './PaymentPanel';
import { Receipt } from './Receipt';
import { ReturnsCard } from './ReturnsCard';
import { promoLine } from './PromoCode';
import { SvgIcon } from './SvgIcon';
import { UpdatesCard } from './Updates';
import { useStock } from './use-stock';
import { EmptyPage, EmptyPageLink, LocalPreviewNotice, PriceBar, Spinner, Notice, ToolButton, useDone } from './ui';

type Facts = Record<string, ReorderFacts>;

/** The line as it can go back in the bag today, or why it cannot. */
function reorderable(item: OrderLine, facts: Facts, stock: Record<string, Availability>) {
  const built = facts[item.productId];
  const f = built && { ...built, price: priceNow(item.productId, built.price) };
  if (!f || !f.colors[item.color] || !f.sizes.includes(item.size)) return { facts: f, ok: false as const, reason: 'gone' as const };
  if (variantStock(stock[item.productId], item.color, item.size).state === 'out_of_stock') return { facts: f, ok: false as const, reason: 'soldOut' as const };
  return { facts: f, ok: true as const };
}

function putBack(item: OrderLine, f: ReorderFacts) {
  addToCart(
    {
      id: item.productId,
      name: item.name,
      brand: f.brand,
      color: item.color,
      colorLabel: f.colors[item.color]!,
      size: item.size,
      unitPrice: f.price,
      image: f.colorImages[item.color] ?? f.image,
      path: f.path,
    },
    Math.min(item.quantity, MAX_QUANTITY),
  );
}

function ItemCard({ item, facts, stock, i18n, index }: { item: OrderLine; facts: Facts; stock: Record<string, Availability>; i18n: I18n; index: number }) {
  const { t, l, href, cents, price, sizeLabel } = i18n;
  const r = reorderable(item, facts, stock);
  const f = r.facts;
  const [added, flash] = useDone();
  const photo = f ? (f.colorImages[item.color] ?? f.image) : undefined;
  const nowCents = f ? Math.round(f.price * 100) : undefined;
  /** Not of an order found by its number and phone. */
  const priced = item.unitPriceCents !== undefined;
  const changed = priced && nowCents !== undefined && nowCents !== item.unitPriceCents;
  return (
    <li class="@container animate-rise-in" style={{ animationDelay: `${120 + index * 70}ms` }}>
      <article class="group flex flex-col gap-3 rounded-2xl border border-outline-variant/60 bg-surface p-2.5 transition-[border-color,box-shadow] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:border-outline hover:shadow-[0_14px_28px_-20px_rgb(0_0_0/0.45)] @[30rem]:flex-row @[30rem]:items-center @[30rem]:pr-4">
        <div class="flex min-w-0 flex-1 items-center gap-3.5">
          <a href={href(`/products/${item.productId}/`)} class="relative block size-20 shrink-0 overflow-hidden rounded-xl bg-surface-container @[30rem]:size-24" tabIndex={-1} aria-hidden="true">
            {photo && <img src={photo} alt="" width={96} height={96} loading="lazy" class="size-full object-cover transition-transform duration-700 ease-(--ease-effects) group-hover:scale-105" />}
            {item.quantity > 1 && <span class="absolute right-1 bottom-1 grid h-5 min-w-5 place-items-center rounded-full bg-night px-1 text-[0.6875rem] font-semibold text-on-night tabular-nums">{item.quantity}</span>}
          </a>
          <div class="flex min-w-0 flex-1 flex-col gap-0.5">
            {f?.brand && <span class="truncate text-label-s tracking-[0.22em] text-on-surface-variant uppercase">{f.brand}</span>}
            <a href={href(`/products/${item.productId}/`)} class="font-display text-title-l leading-tight decoration-outline-variant underline-offset-4 hover:underline">
              {l(item.name)}
            </a>
            <span class="text-body-m text-on-surface-variant">
              {[f?.colors[item.color] ? l(f.colors[item.color]) : '', sizeLabel(item.size), t('order.qty', { count: item.quantity })].filter(Boolean).join(' · ')}
            </span>
          </div>
        </div>
        <div class="flex items-center justify-between gap-3 border-t border-outline-variant/50 pt-2.5 @[30rem]:flex-col @[30rem]:items-end @[30rem]:justify-center @[30rem]:border-0 @[30rem]:pt-0">
          <span class="flex flex-col @[30rem]:items-end">
            <span class="font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{priced && cents(item.unitPriceCents * item.quantity)}</span>
            {priced && item.quantity > 1 && <span class="text-label-m whitespace-nowrap text-on-surface-variant tabular-nums">{t('order.each', { price: cents(item.unitPriceCents) })}</span>}
          </span>
          {r.ok ? (
            <button
              type="button"
              data-ripple
              class="state-layer press-morph inline-flex h-10 items-center gap-1.5 rounded-full border border-outline-variant pr-4 pl-3 text-label-l font-medium whitespace-nowrap transition-[background-color,color,border-color] duration-(--duration-effects) ease-(--ease-effects) hover:border-outline data-[done]:border-transparent data-[done]:bg-inverse-surface data-[done]:text-inverse-on-surface"
              data-done={added || undefined}
              data-tooltip={changed ? t('order.priceNowTip', { price: price(f!.price), paid: cents(item.unitPriceCents) }) : undefined}
              aria-live="polite"
              onClick={() => {
                if (added) return;
                putBack(item, f!);
                flash();
                haptic([10, 40, 10]);
              }}
            >
              <SvgIcon key={String(added)} name={added ? 'check-rounded' : 'add-shopping-cart-rounded'} class="size-5 animate-pop-in" />
              {added ? t('order.added') : t('order.buyAgain')}
            </button>
          ) : (
            <span class="inline-flex h-10 items-center gap-1.5 rounded-full bg-surface-container px-3.5 text-label-l whitespace-nowrap text-on-surface-variant">
              <SvgIcon name="block-rounded" class="size-4" />
              {r.reason === 'soldOut' ? t('order.soldOut') : t('order.gone')}
            </span>
          )}
        </div>
      </article>
    </li>
  );
}

function NotFound({ i18n, message }: { i18n: I18n; message: string }) {
  const { t, href } = i18n;
  return (
    <EmptyPage icon="search-off-rounded" title={t('order.missing.title')} text={message}>
      <EmptyPageLink main href={href('/account/')}>
        {t('order.back')}
      </EmptyPageLink>
      {guestRule !== 'account' && <EmptyPageLink href={href('/track/')}>{t('track.title')}</EmptyPageLink>}
      <EmptyPageLink href={href('/')}>{t('common.keepShopping')}</EmptyPageLink>
    </EmptyPage>
  );
}

export default function OrderDetail({ locale, statusIcons, paymentIcons, channelIcons, returnIcons, facts, emblem, localCode }: { locale: string; statusIcons: StatusIcons; paymentIcons: Record<string, string>; channelIcons: Record<string, string>; returnIcons: StatusIcons; facts: Facts; emblem: string; localCode: string }) {
  const i18n = createI18n(locale);
  const { t, l, href, cents, charged, date, intl } = i18n;
  const [order, setOrder] = useState<Order | null>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [allAdded, flashAll] = useDone(2200);
  const [api, setApi] = useState<AccountBackend>();
  const ids = [...new Set((order?.items ?? []).map((item) => item.productId))];
  const [stock] = useStock(Object.fromEntries(Object.entries(facts).map(([id, f]) => [id, f.availability ?? {}])), ids);
  const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
  const returned = query.has('paid');

  useEffect(() => {
    const id = query.get('id') ?? '';
    readLink();
    accountBackend().then(async (b) => {
      if (!b) return setUnavailable(true);
      setApi(b);
      const key = guestKey(id);
      // Placed without an account, and opened where its key is not known.
      if (!key && query.has('guest')) return location.replace(href(`/track/?id=${encodeURIComponent(id)}`));
      if (!key && !(await b.current())) {
        location.replace(href(`/account/sign-in/?next=${encodeURIComponent(location.pathname + location.search)}`));
        return;
      }
      try {
        const found = id ? await b.getOrder(id) : null;
        if (!found) setError(t(key ? 'track.error.link' : 'order.error.not-found'));
        else keepGuestOrder(found);
        setOrder(found);
      } catch (e) {
        setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
        setOrder(null);
      }
    });
  }, []);

  if (unavailable) return <Notice>{t('auth.unavailable')}</Notice>;
  if (order === undefined) return <Spinner label={t('common.loading')} />;

  const back = (
    <a href={href(order?.guest ? '/track/' : '/account/')} data-ripple class="state-layer press-morph inline-flex h-10 w-fit items-center gap-1 rounded-full pr-4 pl-2 text-label-l font-medium text-on-surface-variant">
      <SvgIcon name="arrow-back-rounded" class="size-5" />
      {t('order.back')}
    </a>
  );
  if (!order)
    return (
      <div class="flex flex-col gap-6 pt-2">
        {back}
        <NotFound i18n={i18n} message={error} />
      </div>
    );

  const number = orderNumber(order.orderId);
  const status = statusById(order.status);
  const steps = orderSteps(order.history);
  // Thanked once it is really in: placed to be paid later, or paid for on the way back.
  const placed = query.has('placed') || (returned && (status?.step ?? 0) > 0);
  const cancelled = !!status && status.step < 0;
  const reached = status?.step ?? 0;
  const method = orderMethod(order.shipping);
  /** Opened with its number and phone alone: whose it is stays out, and what it cost once it left. */
  const found = !!order.guest?.found;
  const priced = order.totalCents !== undefined;
  const a = order.shipping?.address;
  const itemsCents = order.itemsCents ?? order.items.reduce((n, item) => n + item.unitPriceCents * item.quantity, 0);
  const count = order.items.reduce((n, item) => n + item.quantity, 0);
  const estimate = deliveryEstimate(order, orderStatuses, order.shipping?.days, a?.country);
  const late = isLate(estimate);
  const dayMonth = new Intl.DateTimeFormat(intl, { weekday: 'short', day: 'numeric', month: 'short' });
  const lines = order.items.map((item) => ({ item, r: reorderable(item, facts, stock) }));
  const ready = lines.filter((x) => x.r.ok);
  const tracking = order.tracking;
  /** More than one when it left from several places. */
  const parcels = tracking ? [tracking, ...(tracking.more ?? [])] : [];

  let when: { title: string; text: string; tip?: string } | undefined;
  if (estimate?.kind === 'window')
    when = {
      title: t(late ? 'order.late' : 'order.expected'),
      text: late ? t('order.lateDue', { date: dayMonth.format(estimate.to) }) : dayMonth.formatRange(estimate.from, estimate.to),
      tip: t('order.expectedTip', { method: method ? l(method) : '', from: order.shipping!.days![0], to: order.shipping!.days![1], date: date(estimate.since.toISOString()) }),
    };
  else if (estimate?.kind === 'afterPayment') when = { title: t('order.expected'), text: t('order.afterPayment', { from: estimate.from, to: estimate.to }) };
  else if (estimate?.kind === 'delivered' && estimate.at) when = { title: t('order.deliveredOn'), text: dayMonth.format(estimate.at) };

  return (
    <>
      <div class="flex flex-col gap-5 pt-2 print:hidden">
        <div class="flex items-center justify-between gap-3">
          {back}
          <div class="flex gap-2">
            <ToolButton icon="content-copy-outline-rounded" label={t('order.copy')} doneLabel={t('order.copied')} onClick={() => navigator.clipboard?.writeText(number)} />
{!found && <ToolButton icon="print-outline-rounded"label={t(receiptOf(order).state === 'paid' ? 'order.print' : 'order.printSummary')} onClick={() => window.print()} />}
          </div>
        </div>

        {placed && (
          <div class="flex animate-rise-in items-center gap-4 rounded-2xl bg-tertiary-container p-5 text-on-tertiary-container">
            <span class="grid size-12 shrink-0 animate-pop-in place-items-center rounded-[16px] bg-tertiary text-on-tertiary">
              <SvgIcon name="check-circle-rounded" />
            </span>
            <span class="flex flex-col">
              <span class="text-title-l font-medium">{t('order.thanks')}</span>
              <span class="text-body-m">{t(order.guest ? 'order.thanksGuest' : 'order.thanksNote')}</span>
            </span>
          </div>
        )}
        <LocalPreviewNotice i18n={i18n} code={localCode} />

        <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          {/* Where the order is */}
          <section aria-labelledby="order-title" class="lux-stats @container relative isolate flex min-w-0 animate-rise-in flex-col gap-6 overflow-clip rounded-[1.75rem] p-5 text-on-night sm:p-6 lg:sticky lg:top-24">
            <div class="flex items-start justify-between gap-4">
              <div class="flex min-w-0 flex-col gap-1">
                <span class="text-label-m tracking-[0.24em] text-on-night/65 uppercase">{t('order.label')}</span>
                <h1 id="order-title" class="font-display text-display-s leading-none tracking-wide">
                  {number}
                </h1>
                <span class="text-body-m text-on-night/75">{t('order.placed', { date: date(order.createdAt, true) })}</span>
              </div>
              <span class="flex shrink-0 -space-x-4 pt-1" aria-hidden="true">
                {order.items.slice(0, 3).map((item, i) => {
                  const f = facts[item.productId];
                  const src = f ? (f.colorImages[item.color] ?? f.image) : undefined;
                  return src ? (
                    <img key={`${item.productId}-${i}`} src={src} alt="" width={56} height={56} class="size-12 animate-pop-in rounded-full object-cover ring-2 ring-(--panel-2) @[22rem]:size-14" style={{ animationDelay: `${200 + i * 90}ms` }} />
                  ) : null;
                })}
              </span>
            </div>

            <div class="flex flex-col gap-3">
              <div class="flex flex-wrap items-center gap-3">
                <StatusBadge order={order} i18n={i18n} icons={statusIcons} />
                <span class="text-label-m tracking-[0.16em] text-on-night/70 uppercase">{t('common.items', { count })}</span>
              </div>
              {status && <p class="max-w-prose text-body-l text-on-night/85">{late ? t('order.lateNote') : statusNote(order, i18n)}</p>}
            </div>

            {api && order.status === 'SHIPPED' && order.handover?.code && <HandoverCode order={order} api={api} i18n={i18n} onOrder={setOrder} />}
            {found && (
              <p class="flex items-start gap-3 rounded-[1.5rem] bg-white/10 p-4 text-body-m text-on-night/85">
                <SvgIcon name="lock-outline-rounded" class="size-5 shrink-0" />
                {t('order.found')}
              </p>
            )}

            {!cancelled && (
              <ol class="grid grid-cols-[repeat(var(--steps),minmax(0,1fr))] gap-1.5" style={{ '--steps': steps.length }} aria-label={t('order.progress')}>
                {steps.map((s, i) => {
                  const done = s.step <= reached;
                  return (
                    <li key={s.id} class="flex min-w-0 flex-col gap-2" aria-current={s.step === reached ? 'step' : undefined} data-tooltip={l(s.label)}>
                      <span class="h-1 overflow-hidden rounded-full bg-white/20">{done && <span class="lux-step block h-full rounded-full bg-(--chart-1)" style={{ animationDelay: `${300 + i * 120}ms` }} />}</span>
                      <span class={`hidden text-label-s leading-tight text-balance @[26rem]:block ${s.step === reached ? 'text-(--chart-1)' : done ? 'text-on-night/80' : 'text-on-night/45'}`}>{l(s.label)}</span>
                    </li>
                  );
                })}
              </ol>
            )}

            {(when || tracking) && (
              <div class="flex flex-wrap items-end justify-between gap-4 border-t border-white/15 pt-5">
                {when && (
                  <div class="flex items-center gap-3" data-tooltip={when.tip}>
                    <span class="grid size-11 shrink-0 place-items-center rounded-full bg-white/10 text-(--chart-1)">
                      <SvgIcon name={late ? 'schedule-outline-rounded' : 'event-outline-rounded'} class="size-5" />
                    </span>
                    <span class="flex flex-col">
                      <span class="text-label-m tracking-[0.16em] text-on-night/65 uppercase">{when.title}</span>
                      <span class="font-display text-headline-s">{when.text}</span>
                    </span>
                  </div>
                )}
                {parcels.map((parcel, i) => (parcel.url?.startsWith('https://') ? (
                  <a
                    key={i}
                    href={parcel.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-ripple
                    class="state-layer press-morph inline-flex h-12 max-w-full items-center gap-2 bg-on-night px-5 text-label-l font-medium tracking-[0.12em] text-night uppercase"
                    data-tooltip={[parcel.carrier, parcel.number].filter(Boolean).join(' · ')}
                  >
                    <SvgIcon name="local-shipping-outline-rounded" class="size-5 shrink-0" />
                    <span class="truncate">{parcels.length > 1 ? t('order.trackParcelOf', { number: i + 1, count: parcels.length, carrier: parcel.carrier }) : t('order.trackParcel', { carrier: parcel.carrier })}</span>
                    <SvgIcon name="open-in-new-rounded" class="size-4 shrink-0" />
                  </a>
                ) : (
                  <span key={i} class="flex items-center gap-2 text-body-l">
                    <SvgIcon name="local-shipping-outline-rounded" class="size-5 shrink-0" />
                    {[parcel.carrier, parcel.number].filter(Boolean).join(' · ')}
                  </span>
                )))}
              </div>
            )}

            <div class="flex items-end justify-between gap-4 border-t border-white/15 pt-5 empty:hidden">
              {priced && (
                <span class="flex flex-col">
                  <span class="text-label-m tracking-[0.16em] text-on-night/65 uppercase">{t('checkout.total')}</span>
                  <span class="font-display text-headline-l whitespace-nowrap lining-nums tabular-nums">{cents(order.totalCents)}</span>
                </span>
              )}
              {method && (
                <span class="flex items-center gap-2 text-body-m text-on-night/75">
                  <SvgIcon name="local-shipping-outline-rounded" class="size-5 shrink-0" />
                  {l(method)}
                </span>
              )}
            </div>
          </section>

          <div class="flex min-w-0 flex-col gap-4">
            {api && priced && <PaymentPanel order={order} api={api} i18n={i18n} icons={paymentIcons} returned={returned} onOrder={setOrder} />}

            {api && order.cancelAsked && !(found && !priced) && <CancelCard order={order} api={api} i18n={i18n} onOrder={setOrder} />}

            {order.guest?.key && !order.guest.found && <KeepLink order={order} i18n={i18n} />}

            {api && !found && <ReturnsCard order={order} api={api} i18n={i18n} icons={returnIcons} facts={facts} onOrder={setOrder} />}

            {/* The pieces */}
            <section aria-labelledby="items-title" class="flex flex-col gap-3">
              <div class="flex flex-wrap items-center justify-between gap-3 px-1">
                <h2 id="items-title" class="font-display text-headline-s">
                  {t('order.items')}
                </h2>
                {ready.length > 1 && (
                  <button
                    type="button"
                    data-ripple
                    class="state-layer press-morph inline-flex h-10 items-center gap-1.5 rounded-full bg-inverse-surface pr-4 pl-3 text-label-l font-medium text-inverse-on-surface"
                    aria-live="polite"
                    onClick={() => {
                      if (allAdded) return;
                      for (const x of ready) putBack(x.item, x.r.facts!);
                      flashAll();
                      haptic([10, 40, 10]);
                    }}
                  >
                    <SvgIcon key={String(allAdded)} name={allAdded ? 'check-rounded' : 'replay-rounded'} class="size-5 animate-pop-in" />
                    {allAdded ? t('order.addedAll') : t('order.addAll')}
                  </button>
                )}
              </div>
              <ul class="flex flex-col gap-2.5">
                {order.items.map((item, i) => (
                  <ItemCard key={`${item.productId}|${item.color}|${item.size}`} item={item} facts={facts} stock={stock} i18n={i18n} index={i} />
                ))}
              </ul>
            </section>

            {/* Money */}
            {priced && <section aria-labelledby="summary-title" class="flex animate-rise-in flex-col gap-3 rounded-[1.5rem] bg-surface-container-low p-4 [animation-delay:200ms] sm:p-5">
              <h2 id="summary-title" class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">
                {t('order.summary')}
              </h2>
              <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-body-l">
                <dt>{t('order.subtotalItems', { count })}</dt>
                <dd class="text-right whitespace-nowrap tabular-nums">{cents(itemsCents)}</dd>
                {promoLine(order, t, cents).map(([label, value]) => (
                  <Fragment key={label}>
                    <dt>{label}</dt>
                    <dd class="text-right whitespace-nowrap tabular-nums">{value}</dd>
                  </Fragment>
                ))}
                {order.shippingCents !== undefined && (
                  <>
                    <dt>{t('checkout.shippingCost')}</dt>
                    <dd class="text-right whitespace-nowrap tabular-nums">{order.shippingCents === 0 ? t('checkout.free') : cents(order.shippingCents)}</dd>
                  </>
                )}
              </dl>
              <PriceBar label={t('checkout.total')} amount={cents(order.totalCents)} />
              {charged(0) && order.payment?.currency !== i18n.currency && <p class="px-1 text-body-s text-on-surface-variant">{t('checkout.charged', { amount: charged(order.totalCents / 100)!, currency: i18n.currency })}</p>}
            </section>}

            {api && a && !found && <UpdatesCard order={order} api={api} i18n={i18n} icons={channelIcons} onOrder={setOrder} />}

            {/* Delivery */}
            {a && !found && (
              <section aria-labelledby="delivery-title" class="grid animate-rise-in grid-cols-[minmax(0,1fr)] gap-5 rounded-[1.5rem] border border-outline-variant/60 p-4 [animation-delay:260ms] sm:grid-cols-2 sm:p-5">
                <h2 id="delivery-title" class="sr-only">
                  {t('order.delivery')}
                </h2>
                <div class="flex gap-3">
                  <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
                    <SvgIcon name="location-on-outline-rounded" class="size-5" />
                  </span>
                  <div class="flex min-w-0 flex-col gap-1">
                    <h3 class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{t('order.deliverTo')}</h3>
                    <address class="text-body-l not-italic">
                      <span class="block font-medium">{a.name}</span>
                      {[...addressText(a, i18n), ...(a.phone ? [a.phone] : [])].map((line) => (
                        <span key={line} class="block">
                          {line}
                        </span>
                      ))}
                    </address>
                  </div>
                </div>
                {method && (
                  <div class="flex gap-3">
                    <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
                      <SvgIcon name="local-shipping-outline-rounded" class="size-5" />
                    </span>
                    <div class="flex min-w-0 flex-col gap-1">
                      <h3 class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{t('order.method')}</h3>
                      <p class="text-body-l">{l(method)}</p>
                      {order.shipping?.days && <p class="text-body-m text-on-surface-variant">{t('checkout.days', { from: order.shipping.days[0], to: order.shipping.days[1] })}</p>}
                      {parcels.map((parcel, i) => (
                        <p key={i} class="text-body-m break-all text-on-surface-variant">
                          {[parcel.carrier, parcel.number].filter(Boolean).join(' · ')}
                        </p>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {api && !order.cancelAsked && !(found && !priced) && <CancelCard order={order} api={api} i18n={i18n} onOrder={setOrder} />}

            {/* Every step, with its time */}
            <details class="group animate-rise-in rounded-[1.5rem] bg-surface-container-low [animation-delay:320ms]">
              <summary class="state-layer flex cursor-pointer list-none items-center justify-between gap-3 rounded-[1.5rem] p-4 sm:p-5 [&::-webkit-details-marker]:hidden">
                <span class="flex items-center gap-3">
                  <SvgIcon name="receipt-long-outline-rounded" class="size-5 text-on-surface-variant" />
                  <span class="text-title-m font-medium">{t('order.history')}</span>
                </span>
                <SvgIcon name="expand-more-rounded" class="size-6 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-open:rotate-180" />
              </summary>
              <div class="px-4 pb-5 sm:px-5">
                <StatusTimeline order={order} i18n={i18n} icons={statusIcons} />
              </div>
            </details>
          </div>
        </div>
      </div>
      {!found && <Receipt order={order} i18n={i18n} facts={facts} emblem={emblem} />}
    </>
  );
}
