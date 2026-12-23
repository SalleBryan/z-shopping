// The courier's page for one parcel: who and where, what to collect, and the
// customer's code that marks it delivered. It opens from a secret link; the
// secret sits after the # so it is never part of an address sent anywhere.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { addressLines } from '@/lib/address';
import { CourierError, handover, type CourierProblem, type Parcel } from '@/lib/courier';
import { createI18n } from '@/lib/i18n';
import type { ReorderFacts } from '@/lib/reorder';
import { shop } from '@/lib/shop';
import { CodeField, haptic } from './fields';
import { orderNumber } from './orders-ui';
import { SvgIcon } from './SvgIcon';
import { Button, Notice, PriceBar, Spinner } from './ui';

const DIGITS = shop.handover.digits;
const secret = () => location.hash.slice(1);

/** One thing to say, in the middle of the page. */
function Message({ icon, tone, title, text, children }: { icon: Parameters<typeof SvgIcon>[0]['name']; tone: string; title: string; text: string; children?: ComponentChildren }) {
  return (
    <section role="status" class="mx-auto flex w-full max-w-md animate-rise-in flex-col items-center gap-4 rounded-[1.75rem] bg-surface-container-low px-6 py-10 text-center">
      <span class={`grid size-20 animate-pop-in place-items-center rounded-[28px] ${tone}`}>
        <SvgIcon name={icon} class="size-10" />
      </span>
      <h1 class="font-display text-headline-l text-balance">{title}</h1>
      <p class="text-body-l text-pretty text-on-surface-variant">{text}</p>
      {children}
    </section>
  );
}

export default function CourierParcel({ locale, facts }: { locale: string; facts: Record<string, ReorderFacts> }) {
  const i18n = createI18n(locale);
  const { t, l, money, date, country } = i18n;
  const [parcel, setParcel] = useState<Parcel>();
  const [problem, setProblem] = useState<CourierProblem>();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const open = async () => {
    setParcel(undefined);
    setProblem(undefined);
    setCode('');
    setError('');
    setDone(false);
    try {
      setParcel(await handover({ token: secret() }));
    } catch (e) {
      setProblem(e instanceof CourierError ? e.problem : 'generic');
    }
  };
  useEffect(() => {
    open();
    // A second link opened in the same tab only changes what follows the #.
    addEventListener('hashchange', open);
    return () => removeEventListener('hashchange', open);
  }, []);

  const refuse = (message: string) => {
    setError(message);
    setShake((n) => n + 1);
    haptic([30, 40, 30]);
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy || done) return;
    if (code.length < DIGITS) return refuse(t('courier.error.short', { count: DIGITS }));
    setBusy(true);
    setError('');
    try {
      const now = await handover({ token: secret(), code });
      setDone(true);
      haptic([10, 40, 10]);
      // Long enough for the button's check to be seen.
      window.setTimeout(() => setParcel(now), 700);
    } catch (err) {
      const why = err instanceof CourierError ? err : new CourierError('generic');
      if (why.problem === 'gone' || why.problem === 'locked') {
        setProblem(why.problem);
        haptic([30, 40, 30]);
      } else {
        if (why.problem === 'wrong') setCode('');
        refuse(t(`courier.error.${why.problem}`, why.problem === 'wrong' ? { count: why.triesLeft! } : {}));
      }
    }
    setBusy(false);
  };

  if (problem === 'offline' || problem === 'generic')
    return (
      <Message icon={problem === 'offline' ? 'wifi-off-rounded' : 'error-outline-rounded'} tone="bg-secondary-container text-on-secondary-container" title={t('courier.title')} text={t(`courier.error.${problem}`)}>
        <Button onClick={open} class="rounded-full">
          {t('courier.retry')}
        </Button>
      </Message>
    );
  if (problem === 'gone') return <Message icon="link-rounded" tone="bg-secondary-container text-on-secondary-container" title={t('courier.gone.title')} text={t('courier.gone.text')} />;
  if (!parcel) return <Spinner label={t('common.loading')} />;
  if (parcel.status === 'DELIVERED')
    return <Message icon="check-rounded" tone="bg-primary text-on-primary" title={t('courier.done.title')} text={`${t('order.title', { id: orderNumber(parcel.orderId) })}. ${t('courier.done.text', { date: date(parcel.deliveredAt, true) })}`} />;
  if (problem === 'locked' || !parcel.triesLeft) return <Message icon="lock-outline-rounded" tone="bg-error-container text-on-error-container" title={t('courier.locked.title')} text={t('courier.locked.text')} />;

  const a = parcel.address;
  // On few lines, so the code stays in view on a small phone. The country only
  // when it is not the shop's own, which a courier knows.
  const street = addressLines({ ...a, landmark: undefined }).join(', ');
  const lines = [street, a.landmark && t('address.near', { place: a.landmark }), a.country !== shop.country && country(a.country)].filter((line): line is string => !!line);
  const place = [...addressLines(a), country(a.country)].join(', ');
  const action = 'state-layer press-morph inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full px-5 text-label-l font-medium';
  return (
    <div class="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] items-start gap-3 sm:gap-4 md:grid-cols-2">
      <section aria-labelledby="courier-title" class="lux-stats relative isolate flex min-w-0 animate-rise-in flex-col gap-3 overflow-clip rounded-[1.75rem] p-4 text-on-night sm:gap-4 sm:p-6">
        <div class="flex items-center justify-between gap-3 text-label-m tracking-[0.2em] text-on-night/70 uppercase">
          <span>{t('courier.title')}</span>
          <span>{orderNumber(parcel.orderId)}</span>
        </div>
        <div class="flex flex-col gap-1.5">
          <h1 id="courier-title" class="font-display text-headline-l leading-tight text-balance break-words">
            {a.name}
          </h1>
          <address class="text-body-l text-on-night/85 not-italic">
            {lines.map((line) => (
              <span key={line} class="block">
                {line}
              </span>
            ))}
          </address>
        </div>
        <div class="flex gap-2">
          {a.phone && (
            <a href={`tel:${a.phone}`} data-ripple class={`${action} bg-on-night text-night`} aria-label={`${t('courier.call')} ${a.phone}`}>
              <SvgIcon name="call-outline-rounded" class="size-5 shrink-0" />
              {t('courier.call')}
            </a>
          )}
          <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`} target="_blank" rel="noopener noreferrer" data-ripple class={`${action} ${a.phone ? 'border border-on-night/40' : 'bg-on-night text-night'}`}>
            <SvgIcon name="directions-outline-rounded" class="size-5 shrink-0" />
            {t('courier.directions')}
          </a>
        </div>
      </section>

      <form noValidate onSubmit={submit} aria-labelledby="handover-title" class="flex min-w-0 animate-rise-in flex-col gap-3 rounded-[1.75rem] border border-outline-variant/60 p-4 [animation-delay:80ms] sm:gap-4 sm:p-6 md:row-span-2">
        <div class="flex flex-col gap-1">
          <h2 id="handover-title" class="font-display text-headline-s">
            {t('courier.handover')}
          </h2>
          <p class="text-body-m text-on-surface-variant">{t(parcel.collect ? 'courier.leadCash' : 'courier.lead')}</p>
        </div>
        {parcel.collect ? <PriceBar label={t('courier.collect')} amount={money(parcel.collect.amount, parcel.collect.currency)} /> : <Notice tone="success">{t('courier.paid')}</Notice>}
        <CodeField
          length={DIGITS}
          sent={false}
          value={code}
          onInput={(v) => {
            setCode(v);
            if (v) setError('');
          }}
          label={t('courier.code')}
          error={error}
          shake={shake}
        />
        <Button type="submit" variant="inverse" busy={busy} done={done} class="h-12 rounded-full tracking-[0.12em] uppercase">
          {t('courier.confirm')}
        </Button>
      </form>

      <section aria-labelledby="parcel-title" class="flex min-w-0 animate-rise-in flex-col gap-3 [animation-delay:160ms]">
        <h2 id="parcel-title" class="px-1 text-label-m tracking-[0.2em] text-on-surface-variant uppercase">
          {t('courier.items')}
        </h2>
        <ul class="flex flex-col gap-2">
          {parcel.items.map((item) => {
            const f = facts[item.productId];
            const src = f && (f.colorImages[item.color] ?? f.image);
            return (
              <li key={`${item.productId}|${item.color}|${item.size}`} class="flex items-center gap-4 rounded-[1.25rem] bg-surface-container-low p-2.5 pr-4">
                {src && <img src={src} alt="" width={64} height={64} class="size-16 shrink-0 rounded-[14px] object-cover" />}
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="text-title-m font-medium">{l(item.name)}</span>
                  <span class="text-body-m text-on-surface-variant">{[f?.colors[item.color] ? l(f.colors[item.color]!) : item.color, item.size !== 'one-size' && item.size].filter(Boolean).join(' · ')}</span>
                </span>
                <span class="font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{t('order.qty', { count: item.quantity })}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
