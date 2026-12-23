// The shop's orders: what waits to be done in lists, and the order picked from
// them. On wide screens both are side by side; on a phone an order opens over
// its list, and the browser's Back returns to it. Only staff get past the
// first request; src/lib/admin.ts says what each list holds.
import { useEffect, useRef, useState } from 'preact/hooks';
import { accountBackend, AccountError } from '@/lib/account';
import { adminBackend, inView, isPaidOnline, lateBy, orderViews, type AdminBackend, type OrderPage, type ShopOrder } from '@/lib/admin';
import { createI18n, type I18n } from '@/lib/i18n';
import type { ReorderFacts } from '@/lib/reorder';
import { returnStep } from '@/lib/returns';
import { shop } from '@/lib/shop';
import { orderNumber, statusById } from '@/lib/site-data';
import { AdminOrder } from './AdminOrder';
import { SearchBar, haptic } from './fields';
import type { StatusIcons } from './orders-ui';
import { SvgIcon } from './SvgIcon';
import { Button, EmptyPage, EmptyPageLink, Notice, Segments, Spinner, useDone } from './ui';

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

function OrderCard({ order, open, i18n, icons, facts, onOpen, index }: { order: ShopOrder; open: boolean; i18n: I18n; icons: StatusIcons; facts: Record<string, ReorderFacts>; onOpen: () => void; index: number }) {
  const { t, l, money, ago } = i18n;
  const status = statusById(order.status);
  const back = order.returns?.findLast((r) => returnStep(r.status)?.next.length);
  const late = lateBy(order);
  const cash = order.payment && !isPaidOnline(order) && !order.payment.provider && (status?.step ?? 0) > 0 && !order.payment.paidAt;
  const first = order.items[0]!;
  const f = facts[first.productId];
  const count = order.items.reduce((n, i) => n + i.quantity, 0);
  const tag = 'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-label-m font-medium whitespace-nowrap';
  return (
    <li class="animate-rise-in" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
      <button
        type="button"
        data-ripple
        aria-current={open || undefined}
        onClick={onOpen}
        class={`state-layer flex w-full min-w-0 items-start gap-3 rounded-2xl border p-3 text-left transition-[border-color,background-color] duration-(--duration-effects) ${open ? 'border-on-surface bg-surface-container-low' : 'border-outline-variant/60 bg-surface hover:border-outline'}`}
      >
        <span class="relative size-14 shrink-0">
          {f && <img src={f.colorImages[first.color] ?? f.image} alt="" width={56} height={56} class="size-14 rounded-xl object-cover" />}
          {count > 1 && <span class="absolute -right-1 -bottom-1 grid h-5 min-w-5 place-items-center rounded-full bg-inverse-surface px-1 text-[0.6875rem] font-semibold text-inverse-on-surface tabular-nums">{count}</span>}
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-1.5">
          <span class="flex items-baseline justify-between gap-3">
            <span class="truncate text-title-m font-medium">{order.shipping?.address.name}</span>
            <span class="font-display text-title-m whitespace-nowrap lining-nums tabular-nums">{money(String(order.totalCents / 100), order.currency)}</span>
          </span>
          <span class="flex items-baseline justify-between gap-3 text-label-m text-on-surface-variant">
            <span class="truncate">{[orderNumber(order.orderId), order.shipping?.address.city].filter(Boolean).join(' · ')}</span>
            <span class="whitespace-nowrap">{ago(back?.history.at(-1)?.at ?? order.createdAt)}</span>
          </span>
          <span class="flex flex-wrap gap-1.5">
            <span class={`${tag} ${(status?.step ?? 0) < 0 ? 'bg-error-container text-on-error-container' : 'bg-secondary-container text-on-secondary-container'}`}>
              <SvgIcon body={icons[(back ? returnStep(back.status)! : status!).icon]} class="size-4" />
              {back ? t('return.badge', { step: l(returnStep(back.status)!.label) }) : status && l(status.label)}
            </span>
            {late && <span class={`${tag} bg-error-container text-on-error-container`}>{t('order.late')}</span>}
            {cash && <span class={`${tag} border border-outline-variant`}>{t('admin.cash')}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

/** A list with nothing in it: what will be there, and where something waits instead. */
function EmptyList({ view, query, counts, i18n: { t, l }, onGo, onClear }: { view: string; query: string; counts: Record<string, number>; i18n: I18n; onGo: (view: string) => void; onClear: () => void }) {
  const [copied, flash] = useDone();
  const waiting = orderViews.find((v) => v.id !== view && counts[v.id]);
  return (
    <section class="flex animate-rise-in flex-col items-center gap-3 rounded-[1.75rem] border border-outline-variant/60 px-6 py-10 text-center">
      <span class="grid size-14 place-items-center rounded-full bg-surface-container text-on-surface-variant">
        <SvgIcon name={query ? 'search-off-rounded' : 'inbox-outline-rounded'} class="size-7" />
      </span>
      <h2 class="font-display text-headline-s">{query ? t('admin.noMatch', { words: query }) : t(`admin.empty.${view}.title`)}</h2>
      <p class="max-w-prose text-body-m text-on-surface-variant">{t(query ? 'admin.noMatchText' : `admin.empty.${view}.text`)}</p>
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

export default function AdminOrders({ locale, icons, facts }: { locale: string; icons: StatusIcons; facts: Record<string, ReorderFacts> }) {
  const i18n = createI18n(locale);
  const { t, l, href } = i18n;
  const [api, setApi] = useState<AdminBackend>();
  const [shut, setShut] = useState<'off' | 'staff'>();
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
  const failed = (e: unknown) => setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));

  useEffect(() => {
    const media = matchMedia(WIDE);
    const change = () => setWide(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  const enter = () => {
    setError('');
    Promise.all([accountBackend(), adminBackend()]).then(async ([account, admin]) => {
      if (!account || !admin) return setShut('off');
      const who = await account.current();
      if (!who) return location.replace(href(`/account/sign-in/?next=${encodeURIComponent(location.pathname + location.search)}`));
      if (!who.staff) return setShut('staff');
      // Straight to the order in the address, wherever it is by now.
      const id = asked().get('id');
      const found = id ? await admin.search(orderNumber(id)).then((r) => r.orders.find((o) => o.orderId === id), () => undefined) : undefined;
      if (found) {
        setOpen(found);
        setView((now) => [...orderViews.filter((v) => v.id === now), ...orderViews].find((v) => inView(found, v))?.id ?? now);
      }
      setApi(() => admin);
    }).catch(failed);
  };
  useEffect(enter, []);

  /** Loads the list on screen again; `quiet` keeps the one shown until it is there. */
  const load = async (quiet = false) => {
    if (!api) return;
    const mine = ++run.current;
    if (!quiet) setPage(undefined);
    try {
      const found = query ? await api.search(query) : await api.list(view);
      if (mine !== run.current) return;
      setPage(found);
      setMore(false);
      if (found.counts) setCounts(found.counts);
      setError('');
      // The longest wait is what to do next, so a wide screen opens it at once.
      if (!quiet && wide && !query) setOpen((now) => now ?? found.orders[0]);
    } catch (e) {
      if (mine !== run.current) return;
      failed(e);
      if (e instanceof AccountError && e.key === 'admin.error.staff') setShut('staff');
      if (!quiet) setPage({ orders: [] });
    }
  };
  const latest = useRef(load);
  latest.current = load;

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), query ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [api, view, query]);

  // New orders show up by themselves, unless someone is further down the list.
  const further = (page?.orders.length ?? 0) > 0 && more;
  useEffect(() => {
    const look = () => void (document.hidden || further || load(true));
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    document.addEventListener('visibilitychange', look);
    return () => (window.clearInterval(timer), document.removeEventListener('visibilitychange', look));
  }, [api, view, query, further]);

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

  if (shut === 'off') return <Notice>{t('auth.unavailable')}</Notice>;
  if (shut)
    return (
      <EmptyPage icon="lock-outline-rounded" title={t('admin.staff.title')} text={t('admin.staff.text')}>
        <EmptyPageLink main href={href('/')}>
          {t('common.keepShopping')}
        </EmptyPageLink>
        <EmptyPageLink href={href('/account/')}>{t('nav.account')}</EmptyPageLink>
      </EmptyPage>
    );
  const sorry = (again: () => void) => (
    <div class="flex flex-col items-start gap-3">
      <Notice tone="error">{error}</Notice>
      <Button type="button" variant="tonal" class="rounded-full" onClick={again}>
        {t('courier.retry')}
      </Button>
    </div>
  );
  if (!api) return error ? <div class="pt-4">{sorry(enter)}</div> : <Spinner label={t('common.loading')} />;

  const pick = (order: ShopOrder) => {
    if (!wide) left.current = scrollY;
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
    <AdminOrder key={open.orderId} order={open} api={api} i18n={i18n} icons={icons} facts={facts} courier={open.status === 'SHIPPED' ? links[open.orderId] : undefined} onBack={wide ? undefined : close} onChange={changed} />
  );
  if (!wide && detail) return detail;

  return (
    <div class="flex flex-col gap-4 pt-4">
      <div class="grid grid-cols-[minmax(0,1fr)] items-center gap-3 sm:grid-cols-[auto_minmax(0,22rem)] sm:justify-between">
        <h1 class="font-display text-headline-l leading-tight">{t('admin.orders')}</h1>
        <SearchBar id="order-search" size="compact" label={t('admin.search')} placeholder={t('admin.searchHint')} clearLabel={t('search.clear')} value={words} onInput={setWords} />
      </div>
      <Segments
        value={query ? '' : view}
        label={t('admin.lists')}
        options={orderViews.map((v) => ({ id: v.id, label: l(v.label), ...(v.count && counts[v.id] ? { count: counts[v.id] } : {}) }))}
        onChange={go}
      />
      {error && sorry(() => void load())}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)]">
        <div class={`flex min-w-0 flex-col gap-2.5 ${list?.length || open ? '' : 'lg:col-span-2'} lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1.5 [scrollbar-color:var(--color-outline-variant)_transparent] [scrollbar-width:thin]`}>
          {!list && <Spinner label={t('common.loading')} />}
          {list && list.length > 0 && (
            <ul class="flex flex-col gap-2.5" aria-label={query ? t('admin.found') : l(orderViews.find((v) => v.id === view)!.label)}>
              {list.map((order, i) => (
                <OrderCard key={order.orderId} order={order} open={order.orderId === open?.orderId} i18n={i18n} icons={icons} facts={facts} index={i} onOpen={() => (pick(order), haptic(6))} />
              ))}
            </ul>
          )}
          {list?.length === 0 && !error && <EmptyList view={view} query={query} counts={counts} i18n={i18n} onGo={go} onClear={() => setWords('')} />}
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

