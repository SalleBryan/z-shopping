// The shop's orders: what waits to be done in lists, and the order picked from
// them. On wide screens both are side by side; on a phone an order opens over
// its list, and the browser's Back returns to it. Only staff get past the
// first request, and each only gets the steps of their role;
// src/lib/admin.ts says what each list holds.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { asksToCancel, inView, isPaidOnline, lateBy, orderViews, type OrderPage, type ShopOrder } from '@/lib/admin';
import { createI18n, type I18n } from '@/lib/i18n';
import { MAIN, nameOf, type Place } from '@/lib/places';
import type { ReorderFacts } from '@/lib/reorder';
import { returnStep } from '@/lib/returns';
import { shop } from '@/lib/shop';
import { summaryOn } from '@/lib/summary';
import { orderNumber, statusById } from '@/lib/site-data';
import { AdminOrder } from './AdminOrder';
import { ConsoleHead, Doorstep, useDoor, type Inside } from './console-ui';
import { SearchBar, haptic } from './fields';
import { StepLine, type StatusIcons } from './orders-ui';
import { ParcelScene, photosOf, sceneOf } from './parcel-scene';
import { SvgIcon } from './SvgIcon';
import { Button, Notice, Segments, Spinner, useDone } from './ui';

const WIDE = '(min-width: 64rem)';
const LOOK_EVERY_MS = 60_000;
const viewOf = (id: string | null) => orderViews.find((v) => v.id === id)?.id ?? orderViews[0]!.id;
const asked = () => new URLSearchParams(location.search);

/** Keeps what is on screen in the address, so a reload or Back finds it again. */
function remember(set: Record<string, string | null>, how: 'push' | 'replace') {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(set)) v ? url.searchParams.set(k, v) : url.searchParams.delete(k);
  history[how === 'push' ? 'pushState' : 'replaceState'](history.state, '', url);
}

function OrderCard({ order, places, open, i18n, icons, facts, onOpen, index }: { order: ShopOrder; places: Place[]; open: boolean; i18n: I18n; icons: StatusIcons; facts: Record<string, ReorderFacts>; onOpen: () => void; index: number }) {
  const { t, l, money, ago } = i18n;
  const status = statusById(order.status);
  const back = order.returns?.findLast((r) => returnStep(r.status)?.next.length);
  const late = lateBy(order);
  const cash = order.payment && !isPaidOnline(order) && !order.payment.provider && (status?.step ?? 0) > 0 && !order.payment.paidAt;
  const count = order.items.reduce((n, i) => n + i.quantity, 0);
  const photos = photosOf(order.items, facts).slice(0, 2);
  const tag = 'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-label-m font-medium whitespace-nowrap';
  return (
    <li class="animate-rise-in" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
      <button
        type="button"
        data-ripple
        aria-current={open || undefined}
        onClick={onOpen}
        class={`state-layer group grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-4.5 gap-y-4 rounded-[1.5rem] border p-4 text-left transition-[border-color,background-color] duration-(--duration-effects) ${open ? 'border-on-surface bg-surface-container-low' : 'border-outline-variant/60 bg-surface hover:border-outline'}`}
      >
        <span class="relative isolate h-20 w-18">
          {photos.map((src, i) => (
            <img key={src} src={src} alt="" width={72} height={80} style={{ zIndex: -i }} class={`absolute inset-y-0 h-20 rounded-t-full rounded-b-lg object-cover ring-2 ring-surface transition-[translate,rotate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${photos.length > 1 ? 'w-15' : 'w-18'} ${i ? 'left-2.5 origin-bottom rotate-4 brightness-90 group-hover:rotate-8' : 'left-0 group-hover:-translate-y-0.5'}`} />
          ))}
          {count > 1 && <span class="absolute right-0 -bottom-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-inverse-surface px-1 text-[0.6875rem] font-semibold text-inverse-on-surface tabular-nums">{count}</span>}
        </span>
        <span class="flex min-w-0 flex-col justify-center gap-2">
          <span class="flex items-baseline justify-between gap-3">
            <span class="truncate text-title-m font-medium">{order.shipping?.address.name}</span>
            <span class="font-display text-title-m whitespace-nowrap lining-nums tabular-nums">{money(String(order.totalCents / 100), order.currency)}</span>
          </span>
          <span class="flex items-baseline justify-between gap-3 text-label-m text-on-surface-variant">
            <span class="truncate">{[orderNumber(order.orderId), order.shipping?.address.city].filter(Boolean).join(' · ')}</span>
            <span class="whitespace-nowrap">{ago(back?.history.at(-1)?.at ?? order.createdAt)}</span>
          </span>
          <span class="flex flex-wrap gap-2 pt-0.5">
            <span class={`${tag} ${(status?.step ?? 0) < 0 ? 'bg-error-container text-on-error-container' : 'bg-secondary-container text-on-secondary-container'}`}>
              <SvgIcon body={icons[(back ? returnStep(back.status)! : status!).icon]} class="size-4" />
              {back ? t('return.badge', { step: l(returnStep(back.status)!.label) }) : status && l(status.label)}
            </span>
            {asksToCancel(order) && <span class={`${tag} bg-error-container text-on-error-container`}>{t('admin.cancelAskedTag')}</span>}
            {order.status === 'SHIPPED' && order.handover?.problem && <span class={`${tag} bg-error-container text-on-error-container`}>{t('admin.problemTag')}</span>}
            {late && <span class={`${tag} bg-error-container text-on-error-container`}>{t('order.late')}</span>}
            {places.length > 1 && ['PAID', 'CONFIRMED'].includes(order.status) && (
              <span class={`${tag} max-w-full border border-outline-variant`}>
                <SvgIcon name="warehouse-outline-rounded" class="size-4" />
                <span class="truncate">{(order.places ?? [MAIN]).map((id) => nameOf(places, id, t)).join(' + ')}</span>
              </span>
            )}
            {order.guest && <span class={`${tag} border border-outline-variant`}>{t('admin.guest')}</span>}
            {cash && <span class={`${tag} border border-outline-variant`}>{t('admin.cash')}</span>}
          </span>
        </span>
        <StepLine order={order} i18n={i18n} class="col-span-2 gap-1.5" />
      </button>
    </li>
  );
}

/** A list with nothing in it: what will be there, and where something waits instead. */
function EmptyList({ view, query, elsewhere, counts, i18n: { t, l }, onGo, onClear }: { view: string; query: string; /** The other places of the orders that match. */ elsewhere?: string; counts: Record<string, number>; i18n: I18n; onGo: (view: string) => void; onClear: () => void }) {
  const [copied, flash] = useDone();
  const waiting = orderViews.find((v) => v.id !== view && counts[v.id]);
  const here = orderViews.find((v) => v.id === view)!;
  return (
    <section class="lux-banner relative isolate flex animate-rise-in flex-col items-center gap-3 overflow-clip rounded-[1.75rem] px-6 py-7 text-center">
      <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
      {query ? (
        <span class="grid size-14 place-items-center rounded-full bg-surface text-on-surface-variant">
          <SvgIcon name="search-off-rounded" class="size-7" />
        </span>
      ) : (
        <ParcelScene key={view} empty scene={here.returns ? 'back' : sceneOf({ status: here.statuses[0]! })} class="h-36" />
      )}
      <h2 class="font-display text-headline-s">{query ? t(elsewhere ? 'admin.elsewhere' : 'admin.noMatch', { words: query }) : t(`admin.empty.${view}.title`)}</h2>
      <p class="max-w-prose text-body-m text-on-surface-variant">{query && elsewhere ? t('admin.elsewhereText', { places: elsewhere }) : t(query ? 'admin.noMatchText' : `admin.empty.${view}.text`)}</p>
      {query ? (
        <Button type="button" variant="tonal" class="rounded-full" onClick={onClear}>
          {t('search.clear')}
        </Button>
      ) : waiting ? (
        <Button type="button" variant="tonal" class="rounded-full" onClick={() => onGo(waiting.id)}>
          {t('admin.goTo', { list: l(waiting.label), number: counts[waiting.id]! })}
        </Button>
      ) : (
        <Button type="button" variant="tonal" class="rounded-full" onClick={() => void navigator.clipboard?.writeText(shop.url).then(flash)}>
          {t(copied ? 'admin.copied' : 'admin.copyShop')}
        </Button>
      )}
    </section>
  );
}

interface Props {
  icons: StatusIcons;
  facts: Record<string, ReorderFacts>;
  photos: string[];
}

function OrdersPage({ visit, i18n, icons, facts, photos, onLost }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  const { t, l } = i18n;
  const api = visit.api.orders;
  const { can, place: mine } = visit.here;
  /** Where the shop keeps its stock; empty when that is one place. */
  const [places, setPlaces] = useState<Place[]>([]);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState(() => viewOf(asked().get('view')));
  const [words, setWords] = useState('');
  const [page, setPage] = useState<OrderPage>();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<ShopOrder>();
  const [links, setLinks] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  const run = useRef(0);
  /** Where the list was when an order opened over it, to come back to. */
  const left = useRef<number | undefined>(undefined);
  const query = words.trim();
  /** The order in the address that is not here: its number, and the places it is in when that is why. */
  const [missing, setMissing] = useState<{ number: string; elsewhere?: string[] }>();
  // Their role changed, or was taken away, while the page was open: nothing of an order stays on screen.
  const refused = (e: unknown) => {
    if (e instanceof AccountError && ['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(e.key)) onLost();
  };
  const failed = (e: unknown) => (setError(t(e instanceof AccountError ? e.key : 'auth.error.generic')), refused(e));
  const placed = (ids: string[]) => new Intl.ListFormat(i18n.intl).format(ids.map((id) => nameOf(places, id, t)));

  useEffect(() => {
    const media = matchMedia(WIDE);
    const change = () => setWide(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  // Straight to the order in the address, wherever it is by now.
  useEffect(() => {
    const id = asked().get('id');
    if (!id) return setReady(true);
    api
      .search(orderNumber(id))
      .then((r) => {
        const found = r.orders.find((o) => o.orderId === id);
        if (!found) setMissing({ number: orderNumber(id), elsewhere: r.elsewhere }), remember({ id: null }, 'replace');
        return found;
      }, () => undefined)
      .then((found) => {
        if (found) {
          setOpen(found);
          setView((now) => [...orderViews.filter((v) => v.id === now), ...orderViews].find((v) => inView(found, v))?.id ?? now);
        }
        setReady(true);
      });
  }, []);

  /** Loads the list on screen again; `quiet` keeps the one shown until it is there. */
  const load = async (quiet = false) => {
    if (!ready) return;
    const mine = ++run.current;
    if (!quiet) setPage(undefined);
    try {
      const found = query ? await api.search(query) : await api.list(view);
      if (mine !== run.current) return;
      setPage(found);
      setMore(false);
      if (found.counts) setCounts(found.counts), setPlaces(found.places ?? []);
      setError('');
      // The longest wait is what to do next, so a wide screen opens it at once.
      if (!quiet && wide && !query) setOpen((now) => now ?? found.orders[0]);
    } catch (e) {
      if (mine !== run.current) return;
      failed(e);
      if (!quiet) setPage({ orders: [] });
    }
  };
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), query ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [ready, view, query]);

  // New orders show up by themselves, unless someone is further down the list.
  const further = (page?.orders.length ?? 0) > 0 && more;
  useEffect(() => {
    const look = () => void (document.hidden || further || load(true));
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    document.addEventListener('visibilitychange', look);
    return () => (window.clearInterval(timer), document.removeEventListener('visibilitychange', look));
  }, [ready, view, query, further]);

  const shown = useRef(page);
  shown.current = page;
  useEffect(() => {
    const back = () => {
      const id = asked().get('id');
      setOpen(id ? shown.current?.orders.find((o) => o.orderId === id) : undefined);
    };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);

  useEffect(() => {
    if (open || left.current === undefined) return;
    scrollTo({ top: left.current, behavior: 'instant' });
    left.current = undefined;
  }, [open]);

  const sorry = (again: () => void) => (
    <div class="flex flex-col items-start gap-3">
      <Notice tone="error">{error}</Notice>
      <Button type="button" variant="tonal" class="rounded-full" onClick={again}>
        {t('courier.retry')}
      </Button>
    </div>
  );
  if (!ready) return <Spinner label={t('common.loading')} />;

  const pick = (order: ShopOrder) => {
    if (!wide) left.current = scrollY;
    setMissing(undefined);
    setOpen(order);
    remember({ id: order.orderId }, wide ? 'replace' : 'push');
    if (!wide) scrollTo({ top: 0, behavior: 'instant' });
  };
  const close = () => {
    // The way back in the browser and the one on the page are the same step.
    if (left.current !== undefined) return history.back();
    setOpen(undefined);
    remember({ id: null }, 'replace');
  };
  const go = (id: string) => {
    setView(id);
    setWords('');
    setMore(false);
    setMissing(undefined);
    setOpen(undefined);
    remember({ view: id === orderViews[0]!.id ? null : id, id: null }, 'replace');
  };
  const changed = (order: ShopOrder, courier?: string) => {
    setOpen(order);
    if (courier) setLinks((now) => ({ ...now, [order.orderId]: courier }));
    // The database's lists are a moment behind the order itself.
    const here = orderViews.find((v) => v.id === view)!;
    setPage((now) => now && { ...now, orders: now.orders.map((o) => (o.orderId === order.orderId ? order : o)).filter((o) => query || inView(o, here)) });
    window.setTimeout(() => void latest.current(true), 1500);
  };
  const next = async () => {
    const after = page?.next;
    if (!after) return;
    setMore(true);
    try {
      const found = await api.list(view, after);
      setPage((now) => ({ ...found, orders: [...(now?.orders ?? []), ...found.orders] }));
    } catch (e) {
      failed(e);
    }
  };

  const list = page?.orders;
  const detail = open && (
    <AdminOrder key={open.orderId} order={open} api={api} can={can} places={places} mine={mine} i18n={i18n} icons={icons} facts={facts} courier={open.status === 'SHIPPED' ? links[open.orderId] : undefined} onBack={wide ? undefined : close} onChange={changed} onRefused={refused} />
  );
  if (!wide && detail) return detail;

  return (
    <div class="flex flex-col gap-4 pt-4">
      <ConsoleHead page="orders" can={can} photos={photos} i18n={i18n}>
        <SearchBar id="order-search" size="compact" label={t('admin.search')} placeholder={t('admin.searchHint')} clearLabel={t('search.clear')} value={words} onInput={setWords} />
      </ConsoleHead>
      {summaryOn && can.includes('money.view') && (
        <a href={i18n.href('/admin/summary/')} data-ripple class="state-layer press-morph press-card flex animate-rise-in items-center gap-3.5 bg-surface-container-low px-4 py-3 sm:hidden">
          <SvgIcon name="finance-rounded" class="size-6 shrink-0 text-brand" />
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="text-title-s font-medium">{t('summary.title')}</span>
            <span class="text-body-m text-on-surface-variant">{t('summary.from')}</span>
          </span>
          <SvgIcon name="chevron-right-rounded" class="size-5 shrink-0" />
        </a>
      )}
      <Segments
        value={query ? '' : view}
        label={t('admin.lists')}
        options={orderViews.map((v) => ({ id: v.id, label: l(v.label), ...(v.count && counts[v.id] ? { count: counts[v.id] } : {}) }))}
        onChange={go}
      />
      {error && sorry(() => void load())}
      {missing && !query && <Notice>{missing.elsewhere ? t('admin.missing.elsewhere', { id: missing.number, places: placed(missing.elsewhere) }) : t('admin.missing', { id: missing.number })}</Notice>}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)]">
        <div class={`flex min-w-0 flex-col gap-2.5 ${list?.length || open ? '' : 'lg:col-span-2'} lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1.5 [scrollbar-color:var(--color-outline-variant)_transparent] [scrollbar-width:thin]`}>
          {!list && <Spinner label={t('common.loading')} />}
          {list && list.length > 0 && (
            <ul class="flex flex-col gap-3" aria-label={query ? t('admin.found') : l(orderViews.find((v) => v.id === view)!.label)}>
              {list.map((order, i) => (
                <OrderCard key={order.orderId} order={order} places={places} open={order.orderId === open?.orderId} i18n={i18n} icons={icons} facts={facts} index={i} onOpen={() => (pick(order), haptic(6))} />
              ))}
            </ul>
          )}
          {list?.length === 0 && !error && <EmptyList view={view} query={query} elsewhere={page?.elsewhere && placed(page.elsewhere)} counts={counts} i18n={i18n} onGo={go} onClear={() => setWords('')} />}
          {page?.next && (
            <Button type="button" variant="tonal" class="shrink-0 self-center rounded-full" onClick={() => void next()}>
              {t('admin.more')}
            </Button>
          )}
          {page?.cut && <p class="px-1 text-body-m text-on-surface-variant">{t('admin.cut')}</p>}
        </div>
        {wide && detail}
      </div>
    </div>
  );
}

export default function AdminOrders({ locale, ...rest }: Props & { locale: string }) {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('orders', i18n);
  return door.state === 'in' ? <OrdersPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
