// Orders without an account: those kept on this device, and a form that finds
// one again by its number and phone. The picture shows where the newest is.
import { useStore } from '@nanostores/preact';
import { useEffect, useState } from 'preact/hooks';
import { accountBackend, AccountError, type AccountBackend, type Order } from '@/lib/account';
import { parsePhone } from '@/lib/address';
import { createI18n } from '@/lib/i18n';
import { pageCountry } from '@/lib/market';
import { orderNumber } from '@/lib/site-data';
import { $guestOrders, forgetGuestOrder, keepGuestOrder, type GuestOrder } from '@/stores/guest-orders';
import { phoneError, phoneExample } from './address-form';
import { Field, haptic } from './fields';
import { OrderRow, type StatusIcons } from './orders-ui';
import { ParcelScene, sceneOf } from './parcel-scene';
import { SvgIcon } from './SvgIcon';
import { Button, LocalPreviewNotice, Notice, Spinner, ToolButton } from './ui';

/** How many are opened at first, and each time more are asked for. */
const AT_ONCE = 6;
const NUMBER = /^[0-9A-F]{8}$/;
const plain = (number: string) => number.replace(/[\s#]/g, '').toUpperCase();

export default function TrackOrder({ locale, statusIcons, thumbs, localCode }: { locale: string; statusIcons: StatusIcons; thumbs: Record<string, string>; localCode: string }) {
  const i18n = createI18n(locale);
  const { t, href } = i18n;
  const kept = useStore($guestOrders);
  const [api, setApi] = useState<AccountBackend | null>();
  /** What each one is now; null: it is not there any more. */
  const [orders, setOrders] = useState<Record<string, Order | null>>({});
  const [most, setMost] = useState(AT_ONCE);
  const [failed, setFailed] = useState('');
  const [again, setAgain] = useState(0);
  const [forgotten, setForgotten] = useState<GuestOrder>();
  const [number, setNumber] = useState(() => {
    const id = new URLSearchParams(location.search).get('id');
    return id ? orderNumber(id) : '';
  });
  const [phone, setPhone] = useState('');
  const [left, setLeft] = useState({ number: false, phone: false });
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => void accountBackend().then(setApi), []);
  const listed = kept.slice(0, most);
  useEffect(() => {
    if (!api) return;
    const wanted = listed.filter((o) => orders[o.id] === undefined);
    if (!wanted.length) return;
    setFailed('');
    let gone = false;
    Promise.allSettled(wanted.map((o) => api.getOrder(o.id))).then((all) => {
      if (gone) return;
      setOrders((now) => ({ ...now, ...Object.fromEntries(all.flatMap((r, i) => (r.status === 'fulfilled' ? [[wanted[i]!.id, r.value]] : []))) }));
      const no = all.find((r) => r.status === 'rejected');
      if (no) setFailed(t(no.reason instanceof AccountError ? no.reason.key : 'auth.error.generic'));
    });
    return () => void (gone = true);
  }, [api, kept, most, again]);

  if (api === null) return <Notice>{t('auth.unavailable')}</Notice>;

  const country = pageCountry();
  const wrong = {
    number: NUMBER.test(plain(number)) ? '' : t('track.number.wrong'),
    phone: parsePhone(phone, country) ? '' : phoneError(country, i18n),
  };
  const find = async (e: Event) => {
    e.preventDefault();
    if (busy || done || !api) return;
    setError('');
    if (wrong.number || wrong.phone) {
      setLeft({ number: true, phone: true });
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
      return document.getElementById(wrong.number ? 'track-number' : 'track-phone')?.focus();
    }
    setBusy(true);
    try {
      const { orderId } = await api.findOrder(plain(number), phone, country);
      setDone(true);
      haptic([10, 40, 10]);
      // Long enough for the button's check to be seen.
      window.setTimeout(() => location.assign(href(`/account/order/?id=${encodeURIComponent(orderId)}`)), 600);
    } catch (err) {
      setError(t(!(err instanceof AccountError) ? 'auth.error.generic' : err.key === 'order.error.not-found' ? 'track.error.none' : err.key));
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
    }
    setBusy(false);
  };

  const waiting = listed.some((o) => orders[o.id] === undefined) && !failed;
  const rows = listed.flatMap((o) => orders[o.id] ?? []);
  const newest = rows[0];
  const example = phoneExample(country);

  const list = (
    <section aria-labelledby="kept-title" class="flex min-w-0 animate-rise-in flex-col gap-3 [animation-delay:80ms]">
      <h2 id="kept-title" class="px-1 text-label-m tracking-[0.2em] text-on-surface-variant uppercase">
        {t('track.device')}
      </h2>
      {waiting && !rows.length && <Spinner label={t('common.loading')} />}
      <ul class="flex flex-col gap-2.5 empty:hidden">
        {rows.map((order) => (
          <li key={order.orderId} class="grid animate-rise-in grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <OrderRow order={order} i18n={i18n} icons={statusIcons} thumbs={thumbs} />
            <ToolButton
              icon="close-rounded"
              label={t('track.forget', { number: orderNumber(order.orderId) })}
              onClick={() => {
                setForgotten(kept.find((o) => o.id === order.orderId));
                forgetGuestOrder(order.orderId);
                haptic(8);
              }}
            />
          </li>
        ))}
      </ul>
      {!kept.length && (
        <div class="flex items-start gap-4 rounded-[1.5rem] border border-dashed border-outline-variant p-5">
          <span class="grid size-11 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
            <SvgIcon name="receipt-long-outline-rounded" class="size-5" />
          </span>
          <div class="flex min-w-0 flex-col items-start gap-1">
            <p class="text-title-m font-medium">{t('track.none.title')}</p>
            <p class="text-body-m text-on-surface-variant">{t('track.none.text')}</p>
            <a href={href('/')} data-ripple class="state-layer press-morph mt-2 inline-flex h-10 items-center gap-1.5 rounded-full border border-outline-variant px-4 text-label-l font-medium">
              {t('common.keepShopping')}
              <SvgIcon name="arrow-forward-rounded" class="size-4" />
            </a>
          </div>
        </div>
      )}
      {kept.length > 0 && !waiting && !failed && !rows.length && <Notice>{t('track.error.gone')}</Notice>}
      {failed && (
        <div class="flex flex-col items-start gap-2.5">
          <Notice tone="error">{failed}</Notice>
          <Button type="button" variant="tonal" class="rounded-full" onClick={() => (setFailed(''), setAgain((n) => n + 1))}>
            {t('courier.retry')}
          </Button>
        </div>
      )}
      {kept.length > most && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => setMost((n) => n + AT_ONCE)}>
          {t('track.more')}
        </Button>
      )}
      {forgotten && !kept.some((o) => o.id === forgotten.id) && (
        <p role="status" class="flex animate-rise-in flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-surface-container-low px-4 py-2 text-body-m">
          <span class="min-w-0 flex-1">{t('track.forgotten', { number: orderNumber(forgotten.id) })}</span>
          <button
            type="button"
            data-ripple
            class="state-layer press-morph -mr-2 inline-flex h-10 items-center rounded-full px-3 text-label-l font-medium underline underline-offset-4"
            onClick={() => (keepGuestOrder({ orderId: forgotten.id, guest: forgotten }), setForgotten(undefined), haptic(8))}
          >
            {t('track.undo')}
          </button>
        </p>
      )}
    </section>
  );

  const form = (
    <form noValidate onSubmit={find} aria-labelledby="find-title" class="flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.75rem] border border-outline-variant/60 p-5 sm:p-6">
      <div class="flex flex-col gap-1">
        <h2 id="find-title" class="font-display text-headline-s">
          {t('track.find')}
        </h2>
        <p class="text-body-m text-on-surface-variant">{t('track.findText')}</p>
      </div>
      <Field
        id="track-number"
        label={t('track.number')}
        value={number}
        onInput={(v) => (setNumber(v), setError(''))}
        onBlur={() => setLeft((l) => ({ ...l, number: number !== '' || l.number }))}
        maxLength={12}
        autoComplete="off"
        valid={!wrong.number}
        error={left.number && wrong.number ? wrong.number : undefined}
        hint={number ? undefined : t('track.number.hint')}
        shake={left.number && wrong.number ? shake : 0}
      />
      <Field
        id="track-phone"
        label={t('address.phone')}
        value={phone}
        onInput={(v) => (setPhone(v), setError(''))}
        onBlur={() => setLeft((l) => ({ ...l, phone: phone !== '' || l.phone }))}
        type="tel"
        autoComplete="tel"
        maxLength={30}
        valid={!wrong.phone}
        error={left.phone && wrong.phone ? wrong.phone : undefined}
        hint={phone ? undefined : t(example ? 'track.phone.hint' : 'track.phone.hintPlain', { example: example ?? '' })}
        shake={left.phone && wrong.phone ? shake : 0}
      />
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" variant="inverse" busy={busy} done={done} class="h-13 rounded-full tracking-[0.14em] uppercase">
        {t('track.open')}
      </Button>
    </form>
  );

  return (
    <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-5 pt-2 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1fr)] lg:gap-8">
      <section class="lux-banner relative isolate flex min-w-0 animate-rise-in flex-col gap-4 overflow-clip rounded-[1.75rem] p-5 sm:p-7 lg:sticky lg:top-24">
        <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
        <ParcelScene
          key={newest?.status ?? 'none'}
          scene={newest ? sceneOf(newest) : 'road'}
          photos={newest?.items.flatMap((i) => thumbs[i.productId] ?? [])}
          class="mx-auto h-28 max-w-full sm:h-40"
        />
        <div class="flex flex-col gap-2">
          <h1 class="font-display text-display-s leading-none text-balance">{t('track.title')}</h1>
          <p class="text-body-l text-pretty">{t('track.lead')}</p>
        </div>
        <p class="flex flex-wrap items-center gap-x-2 text-body-m">
          {t('track.account')}
          <a href={href('/account/')} class="font-medium underline decoration-current/40 underline-offset-4 transition-[text-decoration-color] duration-(--duration-effects) hover:decoration-current">
            {t('track.toAccount')}
          </a>
        </p>
      </section>
      <div class="flex min-w-0 flex-col gap-6">
        <LocalPreviewNotice i18n={i18n} code={localCode} />
        {kept.length || forgotten ? <>{list}{form}</> : <>{form}{list}</>}
      </div>
    </div>
  );
}
