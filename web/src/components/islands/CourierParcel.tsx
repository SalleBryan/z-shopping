// The courier's page for one parcel: who and where, what to collect, and the
// customer's code that marks it delivered. It opens from a secret link; the
// secret sits after the # so it is never part of an address sent anywhere.
// While it is open it keeps asking whether the parcel is still to be delivered,
// since the shop may cancel it on the way, and it stays on the phone for when
// there is no connection (lib/courier.ts).
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { contactsOf } from '@/lib/about';
import { CourierError, courierProblems, handover, keepParcel, keptParcel, REFRESH_MS, type CourierProblem, type HandoverRequest, type Parcel } from '@/lib/courier';
import { createI18n, type I18n } from '@/lib/i18n';
import type { ReorderFacts } from '@/lib/reorder';
import { shop } from '@/lib/shop';
import { CodeField, haptic } from './fields';
import { AddressPanel, orderNumber, PieceList } from './orders-ui';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, Chip, Notice, PriceBar, Spinner } from './ui';

const DIGITS = shop.handover.digits;
const secret = () => location.hash.slice(1);
/** How to reach the shop from the road, when it gave a number. */
const contacts = contactsOf(shop.business).filter((c) => c.id !== 'mail');

const CallShop = ({ i18n: { t } }: { i18n: I18n }) =>
  contacts.length ? (
    <span class="flex w-full flex-wrap justify-center gap-2">
      {contacts.map((c) => (
        <a key={c.id} href={c.href} {...(c.id === 'whatsapp' ? { target: '_blank', rel: 'noopener noreferrer' } : {})} data-ripple class="state-layer press-morph inline-flex h-11 flex-auto items-center justify-center gap-2 rounded-full border border-outline-variant px-4 text-label-l font-medium whitespace-nowrap">
          <SvgIcon name={c.icon} class="size-5 shrink-0" />
          {t(`courier.shop.${c.id}`)}
        </a>
      ))}
    </span>
  ) : null;

/** One thing to say, in the middle of the page and of the screen, wherever the page was scrolled to. */
function Message({ icon, tone, title, text, children }: { icon: Parameters<typeof SvgIcon>[0]['name']; tone: string; title: string; text: string; children?: ComponentChildren }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    box.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section ref={box} tabIndex={-1} role="status" class="mx-auto flex w-full max-w-md animate-rise-in flex-col items-center gap-4 rounded-[1.75rem] bg-surface-container-low px-6 py-10 text-center outline-none">
      <span class={`grid size-20 animate-pop-in place-items-center rounded-[28px] ${tone}`}>
        <SvgIcon name={icon} class="size-10" />
      </span>
      <h1 class="font-display text-headline-l text-balance">{title}</h1>
      <p class="text-body-l text-pretty text-on-surface-variant">{text}</p>
      {children}
    </section>
  );
}

/** Tells the shop why the parcel was not delivered. */
function NotDelivered({ parcel, busy, i18n, onSay }: { parcel: Extract<Parcel, { status: 'SHIPPED' }>; busy: boolean; i18n: I18n; onSay: (id: string) => void }) {
  const { t, l } = i18n;
  const [picked, setPicked] = useState('');
  const [asked, setAsked] = useState(false);
  return (
    <AskFirst label={t('courier.problem.open')} question={t('courier.problem.title')} keep={t('courier.problem.keep')} yes={t('courier.problem.send')} busy={busy} onYes={() => (picked ? onSay(picked) : (setAsked(true), haptic([30, 40, 30])))}>
      <div role="radiogroup" aria-label={t('courier.problem.title')} class="flex flex-wrap gap-2">
        {courierProblems
          .filter((p) => !p.cash || parcel.collect)
          .map((p) => (
            <Chip key={p.id} name="problem" value={p.id} label={l(p.label)} checked={picked === p.id} onPick={() => (setPicked(p.id), setAsked(false))} />
          ))}
      </div>
      {asked && <Notice tone="error">{t('courier.problem.pick')}</Notice>}
    </AskFirst>
  );
}

export default function CourierParcel({ locale, facts }: { locale: string; facts: Record<string, ReorderFacts> }) {
  const i18n = createI18n(locale);
  const { t, l, money, date } = i18n;
  const [parcel, setParcel] = useState<Parcel>();
  /** When the parcel was last asked for in vain: what is shown may be old. */
  const [staleSince, setStaleSince] = useState<string>();
  const [problem, setProblem] = useState<CourierProblem>();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [telling, setTelling] = useState(false);
  const [done, setDone] = useState(false);
  /** The number of the last question asked: an older answer that comes late is not looked at. */
  const turn = useRef(0);
  const at = useRef('');
  const over = useRef(false);

  /** What the shop's API said about the parcel of this link. */
  const take = (now: Parcel) => {
    at.current = new Date().toISOString();
    over.current = now.status === 'DELIVERED';
    keepParcel(secret(), now);
    setParcel(now);
    setStaleSince(undefined);
    setProblem(undefined);
  };
  /** Whether this ends the page: nothing is left to deliver with this link. */
  const ends = (why: CourierProblem) => {
    if (why !== 'gone' && why !== 'cancelled') return false;
    over.current = true;
    keepParcel(secret());
    setProblem(why);
    haptic([30, 40, 30]);
    return true;
  };
  const ask = async (request: Omit<HandoverRequest, 'token'> = {}) => {
    const mine = ++turn.current;
    try {
      return { mine, now: await handover({ token: secret(), ...request }) };
    } catch (e) {
      return { mine, why: e instanceof CourierError ? e : new CourierError('generic') };
    }
  };
  const look = async () => {
    const { mine, now, why } = await ask();
    if (mine !== turn.current) return;
    if (now) return take(now);
    if (ends(why!.problem)) return;
    const kept = keptParcel(secret());
    if (!kept) return setProblem(why!.problem);
    at.current ||= kept.at;
    setParcel((p) => p ?? kept.parcel);
    setStaleSince(at.current);
    setProblem((p) => (p === 'locked' ? p : undefined));
  };
  const open = () => {
    at.current = '';
    over.current = false;
    setParcel(undefined);
    setStaleSince(undefined);
    setProblem(undefined);
    setCode('');
    setError('');
    setBusy(false);
    setTelling(false);
    setDone(false);
    void look();
  };
  /** Sending a code or a reason: the page does not ask in between. */
  const sending = useRef(false);
  sending.current = busy || telling || done;

  useEffect(() => {
    open();
    const again = () => void (document.hidden || over.current || sending.current || look());
    const timer = window.setInterval(again, REFRESH_MS);
    // A second link opened in the same tab only changes what follows the #.
    addEventListener('hashchange', open);
    addEventListener('online', again);
    addEventListener('offline', again);
    addEventListener('pageshow', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.clearInterval(timer);
      removeEventListener('hashchange', open);
      removeEventListener('online', again);
      removeEventListener('offline', again);
      removeEventListener('pageshow', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, []);

  const refuse = (message: string) => {
    setError(message);
    setShake((n) => n + 1);
    haptic([30, 40, 30]);
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy || done || telling) return;
    if (code.length < DIGITS) return refuse(t('courier.error.short', { count: DIGITS }));
    setBusy(true);
    setError('');
    const { mine, now, why } = await ask({ code });
    if (mine !== turn.current) return;
    setBusy(false);
    if (now) {
      over.current = true;
      setDone(true);
      haptic([10, 40, 10]);
      // Long enough for the button's check to be seen.
      window.setTimeout(() => mine === turn.current && take(now), 700);
    } else if (why!.problem === 'locked') {
      setProblem('locked');
      haptic([30, 40, 30]);
    } else if (!ends(why!.problem)) {
      // What was typed since then stays.
      if (why!.problem === 'wrong') setCode((c) => (c === code ? '' : c));
      refuse(t(`courier.error.${why!.problem}`, why!.problem === 'wrong' ? { count: why!.triesLeft! } : {}));
    }
  };
  const [unsaid, setUnsaid] = useState('');
  const say = async (id: string) => {
    if (busy || done || telling) return;
    setTelling(true);
    setUnsaid('');
    const { mine, now, why } = await ask({ problem: id });
    if (mine !== turn.current) return;
    setTelling(false);
    if (now) (take(now), haptic([10, 40, 10]));
    else if (!ends(why!.problem)) (setUnsaid(t(`courier.error.${why!.problem === 'offline' ? 'offline' : 'generic'}`)), haptic([30, 40, 30]));
  };

  const quiet = 'bg-secondary-container text-on-secondary-container';
  if (problem === 'offline' || problem === 'generic')
    return (
      <Message key={problem} icon={problem === 'offline' ? 'wifi-off-rounded' : 'error-outline-rounded'} tone={quiet} title={t('courier.title')} text={t(`courier.error.${problem}`)}>
        <Button onClick={open} class="rounded-full">
          {t('courier.retry')}
        </Button>
      </Message>
    );
  if (problem === 'cancelled')
    return (
      <Message key={problem} icon="block-rounded" tone="bg-error-container text-on-error-container" title={t('courier.cancelled.title')} text={t('courier.cancelled.text')}>
        <CallShop i18n={i18n} />
      </Message>
    );
  if (problem === 'gone')
    return (
      <Message key={problem} icon="link-rounded" tone={quiet} title={t('courier.gone.title')} text={t('courier.gone.text')}>
        <CallShop i18n={i18n} />
      </Message>
    );
  if (!parcel) return <Spinner label={t('common.loading')} />;
  if (parcel.status === 'DELIVERED')
    return <Message key="done" icon="check-rounded" tone="bg-primary text-on-primary" title={t('courier.done.title')} text={`${t('order.title', { id: orderNumber(parcel.orderId) })}. ${t('courier.done.text', { date: date(parcel.deliveredAt, true) })}`} />;
  if (problem === 'locked' || !parcel.triesLeft)
    return (
      <Message key="locked" icon="lock-outline-rounded" tone="bg-error-container text-on-error-container" title={t('courier.locked.title')} text={t('courier.locked.text')}>
        <CallShop i18n={i18n} />
      </Message>
    );

  const said = courierProblems.find((p) => p.id === parcel.problem?.why);
  const pieces = (part: NonNullable<typeof parcel.parts>[number]) =>
    part.items.map((x) => ({ ...parcel.items.find((i) => i.productId === x.productId && i.color === x.color && i.size === x.size)!, quantity: x.quantity }));
  return (
    <div class="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] items-start gap-3 sm:gap-4 md:grid-cols-2 md:grid-rows-[auto_1fr]">
      <AddressPanel id="courier-title" address={parcel.address} i18n={i18n} label={t('courier.title')} number={orderNumber(parcel.orderId)} />

      <form noValidate onSubmit={submit} aria-labelledby="handover-title" class="flex min-w-0 animate-rise-in flex-col gap-3 rounded-[1.75rem] border border-outline-variant/60 p-4 [animation-delay:80ms] sm:gap-4 sm:p-6 md:row-span-2">
        <div class="flex flex-col gap-1">
          <h2 id="handover-title" class="font-display text-headline-s">
            {t('courier.handover')}
          </h2>
          <p class="text-body-m text-on-surface-variant">{t(parcel.collect ? 'courier.leadCash' : 'courier.lead')}</p>
        </div>
        {staleSince && <Notice tone={parcel.collect ? 'error' : 'info'}>{t(parcel.collect ? 'courier.staleCash' : 'courier.stale', { date: date(staleSince, true) })}</Notice>}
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
        {said && <Notice>{t('courier.problem.told', { date: date(parcel.problem!.at, true), why: l(said.label) })}</Notice>}
        {unsaid && <Notice tone="error">{unsaid}</Notice>}
        <NotDelivered key={parcel.problem?.at} parcel={parcel} busy={telling} i18n={i18n} onSay={say} />
        <CallShop i18n={i18n} />
      </form>

      <section aria-labelledby="parcel-title" class="flex min-w-0 animate-rise-in flex-col gap-3 [animation-delay:160ms]">
        <h2 id="parcel-title" class="px-1 text-label-m tracking-[0.2em] text-on-surface-variant uppercase">
          {t('courier.items')}
        </h2>
        {parcel.parts ? (
          parcel.parts.map((part) => (
            <div key={part.place} class="flex flex-col gap-2">
              <h3 class="flex items-center gap-2 px-1 pt-1 text-title-m font-medium">
                <SvgIcon name="warehouse-outline-rounded" class="size-5 shrink-0 text-on-surface-variant" />
                {t('courier.from', { place: part.name || shop.name })}
              </h3>
              <PieceList items={pieces(part)} facts={facts} i18n={i18n} />
            </div>
          ))
        ) : (
          <PieceList items={parcel.items} facts={facts} i18n={i18n} />
        )}
      </section>
    </div>
  );
}
