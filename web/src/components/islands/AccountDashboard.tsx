// The account page as a three-panel profile, after the profile inspiration:
// who you are on the left, the piece you are waiting for in the middle, and
// your shopping in numbers on the right. Orders are listed underneath.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useStore } from '@nanostores/preact';
import { accountBackend, AccountError, type Account, type AccountBackend, type Order } from '@/lib/account';
import { cleanAddress, type Address } from '@/lib/address';
import { createI18n } from '@/lib/i18n';
import type { Piece } from '@/lib/pieces';
import { orderStatuses, statusById } from '@/lib/site-data';
import { $cartCount } from '@/stores/cart';
import { $favoriteCount } from '@/stores/favorites';
import { $history, $historyOn, clearHistory, forgetView, setHistoryOn } from '@/stores/history';
import { currencyFor, pageCountry, setCountry } from '@/lib/market';
import { shopperInsights } from '@/lib/shopper-insights';
import { Donut, Sparkline, type Point, type Slice } from './account-charts';
import { PhotoPicker, Portrait } from './avatar';
import { CountryPicker, Flag, countryHint } from './country-picker';
import { haptic, Reveal, Switch } from './fields';
import { HistorySheet } from './history-sheet';
import { OrderRow, StatusBadge, orderNumber, type StatusIcons } from './orders-ui';
import { SvgIcon } from './SvgIcon';
import { AddressFields, addressErrors, addressText, emptyAddress, remainingErrors, type AddressErrors } from './address-form';
import { Button, Field, LocalPreviewNotice, Notice, Spinner } from './ui';

type Filter = 'all' | 'progress' | 'delivered' | 'cancelled';
type IconName = NonNullable<Parameters<typeof SvgIcon>[0]['name']>;
const FINAL_STEP = Math.max(...orderStatuses.map((s) => s.step));
const STEPS = orderStatuses.filter((s) => s.step >= 0).sort((a, b) => a.step - b.step);

function group(order: Order): Exclude<Filter, 'all'> {
  const step = statusById(order.status)?.step ?? 0;
  return step < 0 ? 'cancelled' : step >= FINAL_STEP ? 'delivered' : 'progress';
}

/** Counts up to a number, easing out; straight there for reduced motion. */
function useCountUp(target: number) {
  const [value, setValue] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void setValue(target);
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 900);
      const v = Math.round(origin + (target - origin) * (1 - Math.pow(1 - p, 3)));
      from.current = v;
      setValue(v);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

function Counted({ value, format }: { value: number; format?: (n: number) => string }) {
  const shown = useCountUp(value);
  return <>{format ? format(shown) : shown}</>;
}

/** Round icon button: bordered on the profile panel, glass on the dark panels. */
function RoundButton({ icon, label, href, onClick, tone = 'line', badge }: { icon: IconName; label: string; href?: string; onClick?: () => void; tone?: 'line' | 'glass'; badge?: number }) {
  const cls = `state-layer press-morph relative grid size-12 shrink-0 place-items-center rounded-full transition-[background-color,border-color,translate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:-translate-y-0.5 ${
    tone === 'line' ? 'border border-outline-variant text-on-surface hover:border-outline' : 'glass-dark text-on-night'
  }`;
  const control = href ? (
    <a href={href} data-ripple class={cls} aria-label={label} data-tooltip={label}>
      <SvgIcon name={icon} class="size-5" />
    </a>
  ) : (
    <button type="button" data-ripple class={cls} aria-label={label} data-tooltip={label} onClick={onClick}>
      <SvgIcon name={icon} class="size-5" />
    </button>
  );
  if (!badge) return control;
  // The badge sits outside the button, which clips its own contents.
  return (
    <span class="relative shrink-0">
      {control}
      <span
        key={badge}
        class="pointer-events-none absolute -top-0.5 -right-0.5 grid h-[1.125rem] min-w-[1.125rem] animate-pop-in place-items-center rounded-full bg-brand px-1 text-[0.6875rem] leading-none font-semibold text-on-night ring-2 ring-surface-container-low"
      >
        {badge > 99 ? '99+' : badge}
      </span>
    </span>
  );
}

/** Segmented control whose pill slides to the chosen option. */
function Segments({ value, options, onChange, label, tone = 'surface' }: { value: Filter; options: { id: Filter; label: string; count?: number }[]; onChange: (f: Filter) => void; label: string; tone?: 'surface' | 'night' }) {
  const refs = useRef<Partial<Record<Filter, HTMLButtonElement | null>>>({});
  const [pill, setPill] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const el = refs.current[value];
    if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value, options.map((o) => `${o.label}${o.count}`).join()]);
  const night = tone === 'night';
  return (
    <div role="radiogroup" aria-label={label} class={`scroll-row relative flex w-fit max-w-full overflow-x-auto rounded-full p-1 ${night ? 'border border-white/12 bg-black/25' : 'bg-surface-container'}`}>
      <span
        aria-hidden="true"
        class={`absolute top-1 bottom-1 rounded-full transition-[left,width] duration-(--duration-spatial) ease-(--ease-spatial-fast) ${night ? 'bg-on-night' : 'bg-inverse-surface'}`}
        style={{ left: `${pill.left}px`, width: `${pill.width}px` }}
      />
      {options.map((o) => (
        <button
          key={o.id}
          ref={(el) => void (refs.current[o.id] = el)}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          onClick={() => (onChange(o.id), haptic(6))}
          class={`relative z-10 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-label-l font-medium whitespace-nowrap transition-colors duration-(--duration-effects) ${
            o.id === value ? (night ? 'text-night' : 'text-inverse-on-surface') : night ? 'text-on-night/70 hover:text-on-night' : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {o.label}
          {o.count !== undefined && <span class="text-label-m tabular-nums opacity-70">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** One line of the details list: icon, label, value and an edit or lock control. */
function DetailRow({ icon, leading, label, value, action, open, children, delay }: { icon: IconName; leading?: ComponentChildren; label: string; value: ComponentChildren; action?: ComponentChildren; open?: boolean; children?: ComponentChildren; delay: number }) {
  return (
    <li class="flex animate-rise-in flex-col" style={{ animationDelay: `${delay}ms` }}>
      <div class="flex items-center gap-4 py-2.5">
        {leading ?? (
          <span class="grid size-11 shrink-0 place-items-center rounded-full border border-outline-variant text-on-surface-variant">
            <SvgIcon name={icon} class="size-5" />
          </span>
        )}
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="text-label-m text-on-surface-variant">{label}</span>
          <span class="truncate text-body-l" data-tooltip={typeof value === 'string' && value.length > 28 ? value : undefined}>
            {value}
          </span>
        </span>
        {action}
      </div>
      {children !== undefined && <Reveal open={!!open}>{children}</Reveal>}
    </li>
  );
}

function PanelTitle({ children, aside }: { children: ComponentChildren; aside?: ComponentChildren }) {
  return (
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h2 class="font-display text-headline-s">{children}</h2>
      {aside}
    </div>
  );
}

function Tile({ icon, label, children, delay, compact = false }: { icon: IconName; label: string; children: ComponentChildren; delay: number; compact?: boolean }) {
  return (
    <div
      class={`lux-tile @container flex min-w-0 animate-rise-in flex-col rounded-2xl border border-white/10 bg-white/[0.06] ${compact ? 'items-center gap-1 p-3 text-center' : 'gap-3 p-4'}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      <span class={`flex items-center gap-2 text-body-m text-on-night/75 ${compact ? 'flex-col gap-1' : ''}`}>
        <SvgIcon name={icon} class="size-5 text-(--chart-1)" />
        {label}
      </span>
      {/* Figures scale with the tile, so a longer currency (FCFA 718,273) never widens it. */}
      <span class={`font-display whitespace-nowrap lining-nums tabular-nums ${compact ? 'text-headline-s' : 'text-[length:min(var(--text-headline-l),15cqi)] leading-tight'}`}>{children}</span>
    </div>
  );
}

export interface DashboardProps {
  locale: string;
  statusIcons: StatusIcons;
  thumbs: Record<string, string>;
  pieces: Record<string, Piece>;
  labels: { categories: Record<string, string>; brands: Record<string, string> };
  languages: { id: string; label: string; href: string }[];
  localCode: string;
}

export default function AccountDashboard({ locale, statusIcons, thumbs, pieces, labels, languages, localCode }: DashboardProps) {
  const i18n = createI18n(locale);
  const { t, l, href, country, cents, date } = i18n;
  const cartCount = useStore($cartCount);
  const favoriteCount = useStore($favoriteCount);
  const [api, setApi] = useState<AccountBackend | null>();
  const [account, setAccount] = useState<Account | null>();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [editing, setEditing] = useState<'name' | 'address' | 'language' | 'country' | null>(null);
  const [countryDraft, setCountryDraft] = useState('');
  const history = useStore($history);
  const historyOn = useStore($historyOn);
  const [name, setName] = useState('');
  const [address, setAddress] = useState<Address>(emptyAddress());
  const [errors, setErrors] = useState<AddressErrors>({});
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [featured, setFeatured] = useState('');
  const [selected, setSelected] = useState('');

  useEffect(() => {
    accountBackend().then(async (b) => {
      setApi(b);
      if (!b) return;
      const me = await b.current();
      if (!me) {
        location.replace(href(`/account/sign-in/?next=${encodeURIComponent(location.pathname)}`));
        return;
      }
      setAccount(me);
      b.listOrders()
        .then((list) => {
          setOrders(list);
          // Feature the order still on its way, or the latest one.
          setFeatured((list.find((o) => group(o) === 'progress') ?? list[0])?.orderId ?? '');
        })
        .catch(() => setOrdersFailed(true));
    });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 3200);
    return () => window.clearTimeout(id);
  }, [toast]);

  if (api === null) return <Notice>{t('auth.unavailable')}</Notice>;
  if (!api || !account) return <Spinner label={t('common.loading')} />;

  const finish = (next: Account) => {
    setBusy(false);
    setDone(true);
    haptic([8, 30, 8]);
    window.setTimeout(() => {
      setAccount(next);
      setEditing(null);
      setDone(false);
      setToast(t('account.updated'));
    }, 550);
  };
  const fail = (e: unknown) => {
    setBusy(false);
    haptic([14, 50, 14]);
    setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
  };
  const save = async (patch: Partial<Account>) => {
    setBusy(true);
    setError('');
    try {
      finish(await api.updateAccount(patch));
    } catch (e) {
      fail(e);
    }
  };
  const savePicture = async (picture: string | null) => {
    if (!api.setPicture) return;
    setBusy(true);
    setError('');
    try {
      finish(await api.setPicture(picture));
    } catch (e) {
      fail(e);
    }
  };

  // Numbers for the stats panel, following the chosen filter.
  const list = orders ?? [];
  const counts = { all: list.length, progress: 0, delivered: 0, cancelled: 0 };
  for (const o of list) counts[group(o)] += 1;
  const shown = list.filter((o) => filter === 'all' || group(o) === filter);
  const counted = filter === 'cancelled' ? shown : shown.filter((o) => group(o) !== 'cancelled');
  const spent = counted.reduce((n, o) => n + o.totalCents, 0);
  const pieceCount = shown.reduce((n, o) => n + o.items.reduce((m, it) => m + it.quantity, 0), 0);
  const average = counted.length ? Math.round(spent / counted.length) : 0;
  const byCategory = new Map<string, number>();
  for (const o of counted)
    for (const it of o.items) {
      const cat = pieces[it.productId]?.category ?? 'other';
      byCategory.set(cat, (byCategory.get(cat) ?? 0) + it.unitPriceCents * it.quantity);
    }
  const slices: Slice[] = [...byCategory.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id, value]) => ({ id, value, label: labels.categories[id] ?? t('account.otherCategory'), display: cents(value) }));
  const recent: Point[] = [...shown]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-5)
    .map((o) => ({ id: o.orderId, value: o.totalCents, display: i18n.centsShort(o.totalCents), label: new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(o.createdAt)) }));

  // Tier and style notes, from the rules in shopper-insights.ts; no tier when the
  // shop's plan leaves loyalty out.
  const profile = shopperInsights(list, pieces);
  const tierLabel = l(profile.tier?.label);
  const tierTip = profile.next
    ? t('account.tier.next', { spent: cents(profile.spentCents), tier: l(profile.next.tier.label), left: cents(profile.next.remainingCents) })
    : t('account.tier.top', { spent: cents(profile.spentCents) });
  const notes = profile.insights.map((n) => {
    const pct = Math.round(n.share * 100);
    if (n.kind === 'category') return { key: `c-${n.id}`, label: t('account.note.category', { category: labels.categories[n.id] ?? n.id }), tip: t('account.note.categoryTip', { pct, count: n.pieces }) };
    if (n.kind === 'brand') return { key: `b-${n.id}`, label: t('account.note.brand', { brand: labels.brands[n.id] ?? n.id }), tip: t('account.note.brandTip', { pct, count: n.pieces }) };
    return {
      key: `s-${n.category}`,
      label: t('account.note.size', { category: labels.categories[n.category] ?? n.category, size: n.size }),
      tip: t('account.note.sizeTip', { pct, count: n.pieces }),
    };
  });
  const shopCountry = account.country ?? pageCountry();
  const ago = (iso: string) => {
    const mins = Math.round((Date.parse(iso) - Date.now()) / 60_000);
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (Math.abs(mins) < 60) return rtf.format(mins, 'minute');
    if (Math.abs(mins) < 1440) return rtf.format(Math.round(mins / 60), 'hour');
    return rtf.format(Math.round(mins / 1440), 'day');
  };
  const viewed = history.filter((v) => pieces[v.id]);
  const selectedEntry = selected ? history.find((v) => v.id === selected) : undefined;

  const hero = list.find((o) => o.orderId === featured);
  const heroItem = hero?.items[0];
  const heroPiece = heroItem ? pieces[heroItem.productId] : undefined;
  const fallbackImage = Object.values(pieces)[0]?.image;
  const heroStatus = hero ? statusById(hero.status) : undefined;
  const a = account.address;
  const first = account.name.split(' ')[0] ?? '';
  const hour = new Date().getHours();
  const greeting = t(hour < 12 ? 'account.greet.morning' : hour < 18 ? 'account.greet.afternoon' : 'account.greet.evening');
  const filterOptions = (withCounts: boolean) =>
    (['all', 'progress', 'delivered', 'cancelled'] as const).map((id) => ({ id, label: t(`account.filter.${id}`), ...(withCounts ? { count: counts[id] } : {}) }));
  const pencil = (target: NonNullable<typeof editing>, onOpen: () => void) => (
    <RoundButton icon={editing === target ? 'close-rounded' : 'edit-outline-rounded'} label={t(editing === target ? 'common.cancel' : 'common.edit')} onClick={() => (editing === target ? setEditing(null) : (onOpen(), setEditing(target)))} />
  );
  const formButtons = (
    <div class="flex gap-2">
      <Button type="submit" variant="inverse" busy={busy} done={done} class="tracking-[0.16em] uppercase">
        {t('common.save')}
      </Button>
      <Button type="button" variant="text" class="text-on-surface-variant" onClick={() => (setEditing(null), setError(''))}>
        {t('common.cancel')}
      </Button>
    </div>
  );

  return (
    <div class="flex flex-col gap-6 pt-4">
      <LocalPreviewNotice i18n={i18n} code={localCode} />
      {error && <Notice tone="error">{error}</Notice>}

      <div class="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(20rem,22rem)_minmax(0,1fr)_minmax(22rem,26rem)]">
        {/* Profile */}
        <section aria-labelledby="profile-title" class="flex min-w-0 animate-rise-in flex-col gap-6 rounded-[1.75rem] border border-outline-variant/70 bg-surface-container-low p-4 sm:p-6">
          <div class="flex items-center justify-between gap-3">
            <h2 id="profile-title" class="font-display text-headline-s">
              {t('account.profileTitle')}
            </h2>
            <RoundButton icon="logout-rounded" label={t('auth.signOut')} onClick={() => api.signOut().then(() => location.assign(href('/')))} />
          </div>

          <div class="flex flex-col items-center gap-3 text-center">
            {api.setPicture ? (
              <PhotoPicker picture={account.picture} name={account.name} email={account.email} onPick={(p) => void savePicture(p)} t={t} size="size-36" />
            ) : (
              <Portrait picture={account.picture} name={account.name} email={account.email} size="size-36" />
            )}
            {api.setPicture && account.picture && (
              <button type="button" class="text-label-m tracking-[0.16em] text-on-surface-variant uppercase underline decoration-outline-variant underline-offset-4 hover:text-on-surface" onClick={() => void savePicture(null)}>
                {t('account.photo.remove')}
              </button>
            )}
            <div class="flex flex-col items-center gap-1">
              <p class="flex items-center gap-2 font-display text-headline-m">
                {greeting}
                {first && <>, {first}</>}
                {profile.tier && (
                  <span tabIndex={0} data-tooltip={tierTip} class="text-brand">
                    <SvgIcon name="verified-rounded" class="size-6" />
                  </span>
                )}
              </p>
              <p class="text-body-m text-on-surface-variant">
                {tierLabel && `${tierLabel} · `}
                {a ? `${a.city}, ` : ''}
                {country(shopCountry)}
              </p>
            </div>
          </div>

          <div class="flex justify-center gap-2 sm:gap-3">
            <RoundButton icon="shopping-bag-outline-rounded" label={t('account.quick.bag')} href={href('/cart/')} badge={cartCount} />
            <RoundButton icon="favorite-outline-rounded" label={t('account.quick.favorites')} href={href('/favorites/')} badge={favoriteCount} />
            <RoundButton icon="receipt-long-outline-rounded" label={t('account.quick.orders')} onClick={() => document.getElementById('orders-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
            <RoundButton icon="storefront-outline-rounded" label={t('account.quick.shop')} href={href('/')} />
          </div>

          <ul class="flex flex-wrap justify-center gap-2" aria-label={t('account.tags')}>
            {profile.tier && (
              <li tabIndex={0} data-tooltip={tierTip} class="animate-pop-in rounded-full bg-inverse-surface px-4 py-1.5 text-label-l font-medium text-inverse-on-surface">
                {tierLabel}
              </li>
            )}
            {notes.map((n, i) => (
              <li key={n.key} tabIndex={0} data-tooltip={n.tip} class="animate-pop-in rounded-full border border-outline-variant px-4 py-1.5 text-label-l text-on-surface" style={{ animationDelay: `${(i + 1) * 60}ms` }}>
                {n.label}
              </li>
            ))}
          </ul>
          {notes.length === 0 && <p class="-mt-3 text-center text-body-s text-on-surface-variant">{t('account.note.none')}</p>}

          <div class="flex flex-col gap-2">
            <PanelTitle>{t('account.details')}</PanelTitle>
            <ul class="flex flex-col">
              <DetailRow icon="person-outline-rounded" label={t('auth.name')} value={account.name || '-'} delay={120} open={editing === 'name'} action={pencil('name', () => setName(account.name))}>
                <form
                  class="flex flex-col gap-3 pt-1 pb-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (name.trim()) void save({ name: name.trim() });
                  }}
                >
                  <Field id="profile-name" label={t('auth.name')} value={name} onInput={setName} autoComplete="name" required maxLength={120} />
                  {formButtons}
                </form>
              </DetailRow>
              <DetailRow
                icon="mail-outline-rounded"
                label={t('auth.email')}
                value={account.email || t('account.noEmail')}
                delay={170}
                action={
                  <span tabIndex={0} data-tooltip={t('account.emailLocked')} class="grid size-12 shrink-0 place-items-center text-on-surface-variant/70">
                    <SvgIcon name="lock-outline-rounded" class="size-5" />
                  </span>
                }
              />
              <DetailRow
                icon="location-on-outline-rounded"
                label={t('account.address')}
                value={a ? addressText(a, i18n).slice(0, -1).join(', ') : t('account.noAddressShort')}
                delay={220}
                open={editing === 'address'}
                action={pencil('address', () => (setErrors({}), setAddress(a ?? emptyAddress(account.name))))}
              >
                <form
                  class="flex flex-col gap-3 pt-1 pb-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const wrong = addressErrors(address, i18n);
                    setErrors(wrong);
                    if (Object.keys(wrong).length === 0) return void save({ address: cleanAddress(address) });
                    setShake((n) => n + 1);
                    haptic([14, 50, 14]);
                    document.getElementById(`addr-${Object.keys(wrong)[0]}`)?.focus();
                  }}
                >
                  <AddressFields
                    i18n={i18n}
                    value={address}
                    onChange={(next) => (setAddress(next), setErrors((e) => remainingErrors(e, next, i18n)))}
                    errors={errors}
                    shake={shake}
                    onLeave={(k) => {
                      const wrong = addressErrors(address, i18n)[k];
                      if (wrong) setErrors((e) => ({ ...e, [k]: wrong }));
                    }}
                  />
                  {formButtons}
                </form>
              </DetailRow>
              <DetailRow
                icon="public-rounded"
                leading={<Flag code={shopCountry} size="size-11" />}
                label={t('account.country')}
                value={`${country(shopCountry)} · ${currencyFor(shopCountry)}`}
                delay={270}
                open={editing === 'country'}
                action={pencil('country', () => setCountryDraft(shopCountry))}
              >
                <form
                  class="flex flex-col gap-3 pt-1 pb-3"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(true);
                    try {
                      const next = await api.updateAccount({ country: countryDraft });
                      finish(next);
                      // Prices follow the new country on the next render.
                      window.setTimeout(() => setCountry(countryDraft), 700);
                    } catch (err) {
                      fail(err);
                    }
                  }}
                >
                  <CountryPicker
                    i18n={i18n}
                    label={t('account.country')}
                    value={countryDraft}
                    onChange={setCountryDraft}
                    hint={countryHint(i18n, countryDraft || shopCountry)}
                  />
                  {formButtons}
                </form>
              </DetailRow>
              <DetailRow
                icon="language-rounded"
                label={t('account.language')}
                value={languages.find((x) => x.id === locale)?.label ?? locale}
                delay={320}
                open={editing === 'language'}
                action={pencil('language', () => undefined)}
              >
                <div class="flex flex-wrap gap-2 pb-3 pl-15">
                  {languages.map((x) => (
                    <a
                      key={x.id}
                      href={x.href}
                      aria-current={x.id === locale ? 'true' : undefined}
                      class="state-layer press-morph inline-flex h-10 items-center rounded-full border border-outline-variant px-4 text-label-l aria-[current=true]:border-inverse-surface aria-[current=true]:bg-inverse-surface aria-[current=true]:text-inverse-on-surface"
                    >
                      {x.label}
                    </a>
                  ))}
                </div>
              </DetailRow>
            </ul>
          </div>
        </section>

        {/* The piece on its way */}
        <section aria-label={t('account.hero.label')} class="lux-hero-panel relative isolate flex min-h-[34rem] animate-rise-in flex-col justify-between overflow-clip rounded-[1.75rem] bg-night p-5 text-on-night [animation-delay:80ms] lg:order-last lg:col-span-2 xl:order-none xl:col-span-1">
          {orders !== null && (heroPiece?.image ?? fallbackImage) && (
            <div key={featured} class="lux-hero absolute inset-0 -z-10">
              <img src={heroPiece?.image ?? fallbackImage} alt={heroItem ? l(heroItem.name) : ''} class="size-full object-cover" />
            </div>
          )}
          <div aria-hidden="true" class="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,color-mix(in_srgb,var(--night)_55%,transparent),transparent_28%,transparent_45%,color-mix(in_srgb,var(--night)_90%,transparent))]" />

          <div class="flex justify-end">
            {list.length > 1 && (
              <label class="glass-dark relative flex min-w-56 cursor-pointer flex-col rounded-2xl px-4 py-2.5 pr-11">
                <span class="text-label-m text-on-night/65">{t('account.hero.showing')}</span>
                <span class="font-display text-title-l text-(--chart-1)">{hero ? t('order.title', { id: orderNumber(hero.orderId) }) : '-'}</span>
                <SvgIcon name="expand-more-rounded" class="absolute top-1/2 right-3 size-6 -translate-y-1/2" />
                {/* The open list is drawn by the browser: give it the panel's dark scheme and its own colours, never the inherited light text on a white list. */}
                <select
                  class="absolute inset-0 cursor-pointer text-on-night opacity-0 [color-scheme:dark]"
                  value={featured}
                  aria-label={t('account.hero.showing')}
                  onChange={(e) => (setFeatured((e.currentTarget as HTMLSelectElement).value), haptic(6))}
                >
                  {list.map((o) => (
                    <option key={o.orderId} value={o.orderId} class="bg-night text-on-night">
                      {t('order.title', { id: orderNumber(o.orderId) })} · {l(statusById(o.status)?.label ?? o.status)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {hero && heroItem ? (
            <div key={`caption-${featured}`} class="flex flex-col gap-4">
              <div class="flex flex-col gap-2">
                <div class="flex animate-rise-in flex-wrap items-center gap-3 [animation-delay:120ms]">
                  <StatusBadge order={hero} i18n={i18n} icons={statusIcons} />
                  {heroPiece && <span class="text-label-m tracking-[0.24em] text-on-night/75 uppercase">{labels.brands[heroPiece.brand] ?? ''}</span>}
                </div>
                <p class="animate-rise-in font-display text-display-s [animation-delay:200ms]">{l(heroItem.name)}</p>
                <p class="animate-rise-in text-body-m text-on-night/75 [animation-delay:260ms]">
                  {t('order.title', { id: orderNumber(hero.orderId) })} · {date(hero.createdAt)} · {cents(hero.totalCents)}
                </p>
              </div>
              {/* Progress through the order's steps */}
              {heroStatus && heroStatus.step >= 0 && (
                <ol class="flex gap-1.5" aria-label={l(heroStatus.label)}>
                  {STEPS.map((s, i) => (
                    <li key={s.id} class="h-1 flex-1 overflow-hidden rounded-full bg-white/20" data-tooltip={l(s.label)}>
                      {s.step <= heroStatus.step && <span class="lux-step block h-full rounded-full bg-(--chart-1)" style={{ animationDelay: `${300 + i * 110}ms` }} />}
                    </li>
                  ))}
                </ol>
              )}
              <div class="flex justify-center gap-3 pt-1">
                <RoundButton tone="glass" icon="local-shipping-outline-rounded" label={t('account.hero.track')} href={href(`/account/order/?id=${encodeURIComponent(hero.orderId)}`)} />
                <RoundButton tone="glass" icon="checkroom-rounded" label={t('account.hero.piece')} href={href(`/products/${heroItem.productId}/`)} />
                <RoundButton tone="glass" icon="shopping-bag-outline-rounded" label={t('account.quick.bag')} href={href('/cart/')} />
                <RoundButton tone="glass" icon="storefront-outline-rounded" label={t('account.quick.shop')} href={href('/')} />
              </div>
            </div>
          ) : orders === null && !ordersFailed ? (
            <span aria-hidden="true" />
          ) : (
            <div class="flex animate-rise-in flex-col items-start gap-3">
              <p class="font-display text-display-s">{t('account.hero.empty')}</p>
              <p class="text-body-m text-on-night/75">{t('account.hero.emptyLead')}</p>
              <a href={href('/')} data-ripple class="state-layer press-morph mt-2 inline-flex h-12 items-center gap-2 bg-on-night px-6 text-label-l font-medium tracking-[0.16em] text-night uppercase">
                {t('common.keepShopping')}
                <SvgIcon name="arrow-forward-rounded" class="size-5" />
              </a>
            </div>
          )}
        </section>

        {/* Shopping in numbers */}
        <section aria-labelledby="stats-title" class="lux-stats flex min-w-0 animate-rise-in flex-col gap-6 rounded-[1.75rem] p-4 text-on-night [animation-delay:160ms] sm:p-6">
          <div class="flex flex-col gap-3">
            <h2 id="stats-title" class="font-display text-headline-s">
              {t('account.statsTitle')}
            </h2>
            {list.length > 0 && <Segments tone="night" value={filter} onChange={setFilter} label={t('account.filter.label')} options={filterOptions(false)} />}
          </div>
          {orders === null && !ordersFailed ? (
            <Spinner label={t('common.loading')} />
          ) : list.length === 0 ? (
            // A fresh account: say what will build up here instead of a wall of zeros.
            <div class="flex flex-1 animate-rise-in flex-col justify-between gap-8">
              <div class="flex flex-col gap-3">
                <p class="font-display text-display-s">{t('account.statsEmpty.title')}</p>
                <p class="text-body-m text-on-night/75">{t('account.statsEmpty.lead')}</p>
              </div>
              <ul class="flex flex-col gap-3">
                {(
                  [
                    ['payments-outline-rounded', 'account.statsEmpty.spend'],
                    ['checkroom-rounded', 'account.statsEmpty.categories'],
                    ...(profile.next ? ([['workspace-premium-outline-rounded', 'account.statsEmpty.tier']] as const) : []),
                  ] as const
                ).map(([icon, key], i) => (
                  <li key={key} class="flex animate-rise-in items-center gap-4 rounded-2xl border border-dashed border-white/20 p-4 text-body-m text-on-night/80" style={{ animationDelay: `${150 + i * 80}ms` }}>
                    <SvgIcon name={icon} class="size-5 shrink-0 text-(--chart-1)" />
                    {t(key, { left: profile.next ? cents(profile.next.remainingCents) : '' })}
                  </li>
                ))}
              </ul>
              <a href={href('/')} data-ripple class="state-layer press-morph inline-flex h-12 w-fit items-center gap-2 bg-on-night px-6 text-label-l font-medium tracking-[0.16em] text-night uppercase">
                {t('account.statsEmpty.cta')}
                <SvgIcon name="arrow-forward-rounded" class="size-5" />
              </a>
            </div>
          ) : (
            <>
              <div class="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3">
                <Tile icon="receipt-long-outline-rounded" label={t('account.stat.orders')} delay={200}>
                  <Counted value={shown.length} />
                </Tile>
                <Tile icon="payments-outline-rounded" label={t('account.stat.spent')} delay={250}>
                  <Counted value={spent} format={cents} />
                </Tile>
                <Tile icon="checkroom-rounded" label={t('account.stat.pieces')} delay={300}>
                  <Counted value={pieceCount} />
                </Tile>
                <Tile icon="sell-outline-rounded" label={t('account.stat.average')} delay={350}>
                  <Counted value={average} format={cents} />
                </Tile>
              </div>

              <div class="flex flex-col gap-3">
                <h3 class="font-display text-title-l">{t('account.overview')}</h3>
                <div class="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-3">
                  <Tile compact icon="home-outline-rounded" label={t('account.stat.delivered')} delay={400}>
                    <Counted value={counts.delivered} />
                  </Tile>
                  <Tile compact icon="local-shipping-outline-rounded" label={t('account.stat.onTheWay')} delay={450}>
                    <Counted value={counts.progress} />
                  </Tile>
                  <Tile compact icon="favorite-outline-rounded" label={t('account.stat.saved')} delay={500}>
                    <Counted value={favoriteCount} />
                  </Tile>
                </div>
              </div>

              <div class="flex flex-col gap-3">
                <h3 class="font-display text-title-l">{t('account.byCategory')}</h3>
                <Donut slices={slices} centre={cents(spent)} caption={t('account.stat.spent')} empty={t('account.filter.empty')} />
              </div>

              <div class="flex flex-col gap-3">
                <h3 class="flex items-baseline gap-2 font-display text-title-l">
                  {t('account.recent')}
                  <span class="font-sans text-label-m text-on-night/60">{t('account.recentNote', { count: recent.length })}</span>
                </h3>
                <Sparkline points={recent} empty={t('account.filter.empty')} />
              </div>
            </>
          )}
        </section>
      </div>

      {/* Shopping history: pieces looked at in this browser, with an on/off switch */}
      <section aria-labelledby="history-title" class="flex min-w-0 animate-rise-in flex-col gap-5 rounded-[1.75rem] border border-outline-variant/70 bg-surface-container-low p-4 [animation-delay:200ms] sm:p-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="flex flex-col gap-1">
            <h2 id="history-title" class="font-display text-headline-s">
              {t('account.history.title')}
            </h2>
            <p id="history-note" class="max-w-[60ch] text-body-s text-on-surface-variant">
              {t(historyOn ? 'account.history.noteOn' : 'account.history.noteOff')}
            </p>
          </div>
          <div class="flex items-center gap-3">
            {historyOn && viewed.length > 0 && (
              <button
                type="button"
                class="text-label-m tracking-[0.16em] text-on-surface-variant uppercase underline decoration-outline-variant underline-offset-4 hover:text-on-surface"
                onClick={() => (clearHistory(), setToast(t('account.history.cleared')))}
              >
                {t('account.history.clear')}
              </button>
            )}
            <span class="text-label-l text-on-surface-variant">{t('account.history.setting')}</span>
            <Switch
              checked={historyOn}
              label={t('account.history.setting')}
              describedBy="history-note"
              onChange={(on) => (setHistoryOn(on), setToast(t(on ? 'account.history.turnedOn' : 'account.history.turnedOff')))}
            />
          </div>
        </div>
        {!historyOn ? (
          <p key="off" class="flex animate-rise-in items-center gap-3 rounded-2xl border border-dashed border-outline-variant p-5 text-body-m text-on-surface-variant">
            <SvgIcon name="visibility-off-outline-rounded" class="size-5 shrink-0" />
            {t('account.history.off')}
          </p>
        ) : viewed.length === 0 ? (
          <p key="empty" class="flex animate-rise-in items-center gap-3 rounded-2xl border border-dashed border-outline-variant p-5 text-body-m text-on-surface-variant">
            <SvgIcon name="visibility-outline-rounded" class="size-5 shrink-0" />
            {t('account.history.empty')}
          </p>
        ) : (
          <ul key="list" class="scroll-row -mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1">
            {viewed.map((v, i) => {
              const piece = pieces[v.id]!;
              return (
                <li key={v.id} class="w-40 shrink-0 animate-rise-in snap-start sm:w-44" style={{ animationDelay: `${i * 50}ms` }}>
                  <button
                    type="button"
                    data-ripple
                    aria-haspopup="dialog"
                    aria-label={t('account.piece.open', { name: l(piece.name) })}
                    onClick={() => setSelected(v.id)}
                    class="state-layer group flex w-full flex-col gap-2 rounded-2xl p-1.5 text-left"
                  >
                    <span class="block aspect-square overflow-hidden rounded-xl bg-surface-container">
                      {thumbs[v.id] && <img src={thumbs[v.id]} alt="" loading="lazy" class="size-full object-cover transition-transform duration-(--duration-spatial) ease-(--ease-spatial) group-hover:scale-105" />}
                    </span>
                    <span class="flex flex-col px-1">
                      <span class="text-label-m tracking-[0.18em] text-on-surface-variant uppercase">{labels.brands[piece.brand] ?? ''}</span>
                      <span class="truncate font-display text-title-m">{l(piece.name)}</span>
                      <span class="text-body-s font-medium whitespace-nowrap tabular-nums">{i18n.price(piece.price)}</span>
                      <span class="truncate text-body-s text-on-surface-variant">{ago(v.at)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {selectedEntry && pieces[selectedEntry.id] && (
        <HistorySheet
          key={selectedEntry.id}
          entry={selectedEntry}
          piece={pieces[selectedEntry.id]!}
          brand={labels.brands[pieces[selectedEntry.id]!.brand] ?? ''}
          image={pieces[selectedEntry.id]!.image ?? thumbs[selectedEntry.id]}
          orders={orders}
          i18n={i18n}
          icons={statusIcons}
          thumbs={thumbs}
          ago={ago}
          onClose={() => setSelected('')}
          onForget={() => (forgetView(selectedEntry.id), setToast(t('account.piece.removed')))}
        />
      )}

      {/* Every order */}
      <section aria-labelledby="orders-title" class="flex min-w-0 scroll-mt-28 animate-rise-in flex-col gap-5 rounded-[1.75rem] border border-outline-variant/70 bg-surface-container-low p-4 [animation-delay:240ms] sm:p-6">
        <PanelTitle aside={orders && orders.length > 0 && <Segments value={filter} onChange={setFilter} label={t('account.filter.label')} options={filterOptions(true)} />}>
          <span id="orders-title">{t('account.allOrders')}</span>
        </PanelTitle>
        {ordersFailed ? (
          <Notice tone="error">{t('account.ordersFailed')}</Notice>
        ) : orders === null ? (
          <Spinner label={t('common.loading')} />
        ) : orders.length === 0 ? (
          <div class="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-outline-variant p-6">
            <p class="font-display text-headline-s">{t('account.noOrders')}</p>
            <p class="text-body-m text-on-surface-variant">{t('account.noOrdersLead')}</p>
          </div>
        ) : shown.length === 0 ? (
          <p key={`empty-${filter}`} class="animate-rise-in py-4 text-body-m text-on-surface-variant">
            {t('account.filter.empty')}
          </p>
        ) : (
          <ul key={filter} class="grid grid-cols-[minmax(0,1fr)] gap-2.5 xl:grid-cols-2">
            {shown.map((o, i) => (
              <li key={o.orderId} class="animate-rise-in" style={{ animationDelay: `${i * 60}ms` }}>
                <OrderRow order={o} i18n={i18n} icons={statusIcons} thumbs={thumbs} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {toast && (
        <p
          role="status"
          class="fixed bottom-6 left-1/2 z-50 flex h-12 -translate-x-1/2 animate-rise-in items-center gap-3 rounded-full bg-inverse-surface pr-6 pl-4 text-body-m text-inverse-on-surface shadow-[0_12px_32px_-12px_rgb(0_0_0/0.45)]"
        >
          <SvgIcon name="check-circle-rounded" class="size-5" />
          {toast}
        </p>
      )}
    </div>
  );
}
