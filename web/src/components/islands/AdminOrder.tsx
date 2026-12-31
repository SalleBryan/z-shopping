// One order as the shop works on it: what to do next first, then what goes in
// the parcel, who it goes to, the money, and what to tell the customer. Every
// step is checked again by the order API, which also refuses one that somebody
// else has taken meanwhile; the order is then loaded again.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { courierProblems } from '@/lib/courier';
import { asksToCancel, byHand, cancelReasons, canCancel, lateBy, mayKeep, moneyIn, type AdminBackend, type Beside as Kept, type OrderAction, type ShopOrder } from '@/lib/admin';
import type { I18n } from '@/lib/i18n';
import { icons as builtIn } from '@/lib/icons';
import { MAIN, nameOf, partsOf, type Place } from '@/lib/places';
import { paymentMethod } from '@/lib/payments';
import { receiptOf } from '@/lib/receipt';
import type { ReorderFacts } from '@/lib/reorder';
import { NOTE_LENGTH, reasonById, refundBy, returnStep, type OrderReturn } from '@/lib/returns';
import { orderNumber, statusById } from '@/lib/site-data';
import { needed } from '@/lib/staff';
import { summaryOn } from '@/lib/summary';
import { whatsApp } from '@/lib/whatsapp';
import { Field, Reveal, Switch, haptic } from './fields';
import { AddressPanel, panelAction, PieceList, StatusBadge, StepLine, type StatusIcons } from './orders-ui';
import { SelectField } from './picker';
import { NotPacked, PackPlaces } from './pack-places';
import { ParcelScene, photosOf, sceneOf, sceneOfReturn, type Scene } from './parcel-scene';
import { returnLine } from './ReturnsCard';
import { promoLine } from './PromoCode';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, Chip, ChoiceCard, IconCircle, Notice, Segments, StepBack, ToolButton } from './ui';

interface Props {
  order: ShopOrder;
  api: AdminBackend;
  /** What this person's role allows. */
  can: string[];
  /** The shop's places when it has several, and the only one this person works in. */
  places: Place[];
  mine?: string;
  i18n: I18n;
  icons: StatusIcons;
  facts: Record<string, ReorderFacts>;
  /** The secret of the link just made for its courier. */
  courier?: string;
  onBack?: () => void;
  onChange: (order: ShopOrder, courier?: string) => void;
  /** Something was refused: they may no longer see any of this. */
  onRefused: (e: unknown) => void;
}
/** Sends a step to the shop's server; false when it was refused. */
type Act = (action: OrderAction) => Promise<boolean>;

/** Steps that leave the order where it is. */
const PARTLY = ['pack', 'unpack', 'bring', 'brought', 'cash'];
/** Whether this person may take a step. */
type May = (action: OrderAction) => boolean;

const CARD = 'flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 sm:p-5';
const LABEL = 'text-label-m tracking-[0.2em] text-on-surface-variant uppercase';

function Card({ title, children, delay = 0 }: { title: string; children: ComponentChildren; delay?: number }) {
  return (
    <section class={CARD} style={{ animationDelay: `${delay}ms` }}>
      <h3 class={LABEL}>{title}</h3>
      {children}
    </section>
  );
}

/** What is to be done, in words and beside it (above, on a phone) as a picture. */
function Work({ scene, photos, order, i18n, fresh, children }: { scene: Scene; photos: string[]; order?: ShopOrder; i18n: I18n; fresh?: boolean; children: ComponentChildren }) {
  return (
    <div class="grid grid-cols-[minmax(0,1fr)] items-center gap-4 @lg:grid-cols-[minmax(0,1fr)_13rem]">
      <div class="lux-banner relative isolate flex flex-col gap-2 overflow-clip rounded-[1.25rem] p-3 @lg:order-last">
        <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
        <div class="relative">
          {fresh && (
            <span aria-hidden="true" class="absolute inset-0">
              {Array.from({ length: 16 }, (_, i) => (
                <i key={i} class="lux-ray" style={{ '--turn': `${i * 22.5}deg` }} />
              ))}
            </span>
          )}
          <ParcelScene scene={scene} photos={photos} class="mx-auto h-28 max-w-full" />
        </div>
        {order && <StepLine order={order} i18n={i18n} tips />}
      </div>
      {children}
    </div>
  );
}

/** Who carries it: the shop's courier, who gets a link, or a carrier with a number of its own. */
/** Who carries it, when that was typed. */
const named = (name: string) => (name.trim() ? { name: name.trim() } : {});
/** Whether the shop's API takes this name (CARRIER in infra/functions/admin.py). */
const nameTaken = (name: string) => !name.trim() || /^[\p{L}\p{N}_ .,'&()/-]{2,40}$/u.test(name.trim());
/** `shake`: how many times it was sent as it is. */
function CourierName({ value, onInput, shake, i18n: { t } }: { value: string; onInput: (value: string) => void; shake: number; i18n: I18n }) {
  const [left, setLeft] = useState(false);
  const wrong = !nameTaken(value);
  return <Field label={t('admin.courierName')} hint={t('admin.courierName.hint')} value={value} onInput={(v) => onInput(v.replace(/’/g, "'"))} onBlur={() => setLeft(true)} error={wrong && (left || shake) ? t('admin.courierName.wrong') : ''} shake={wrong ? shake : 0} maxLength={40} autoComplete="off" />;
}

function SendForm({ order, places, i18n, busy, act }: { order: ShopOrder; places: Place[]; i18n: I18n; busy: boolean; act: Act }) {
  const { t } = i18n;
  const fixing = order.status === 'SHIPPED';
  const [by, setBy] = useState<'courier' | 'carrier'>(fixing ? 'carrier' : 'courier');
  /** One parcel from each place it was packed in. */
  const from = places.length > 1 ? partsOf(order).map((p) => p.place) : [MAIN];
  const known = order.tracking ? [order.tracking, ...(order.tracking.more ?? [])] : [];
  /** What was typed for each. How many there are is only known once the shop's places are. */
  const [typed, setTyped] = useState<Record<number, Partial<Record<'carrier' | 'number' | 'url', string>>>>({});
  const parcels = from.map((_, i) => ({ carrier: known[i]?.carrier ?? '', number: known[i]?.number ?? '', url: known[i]?.url ?? '', ...typed[i] }));
  const [courier, setCourier] = useState('');
  const [left, setLeft] = useState<Record<string, boolean>>({});
  const [shake, setShake] = useState(0);
  const wrong = parcels.map(({ carrier, number, url }) => ({
    carrier: carrier.trim().length < 2 ? t('admin.carrier.missing') : '',
    number: number.trim() && !/^[A-Za-z0-9 ./-]{3,40}$/.test(number.trim()) ? t('admin.carrier.numberWrong') : '',
    url: url.trim() && !/^https:\/\/[^\s"'<>\\]{4,300}$/.test(url.trim()) ? t('admin.carrier.urlWrong') : '',
  }));
  type Part = 'carrier' | 'number' | 'url';
  const field = (i: number, id: Part) => ({
    value: parcels[i]![id],
    onInput: (value: string) => setTyped((all) => ({ ...all, [i]: { ...all[i], [id]: value } })),
    onBlur: () => setLeft((now) => ({ ...now, [`${id}${i}`]: true })),
    error: left[`${id}${i}`] ? wrong[i]![id] : '',
    shake: wrong[i]![id] ? shake : 0,
  });
  const submit = (e: Event) => {
    e.preventDefault();
    if (by === 'courier' && nameTaken(courier)) return void act({ do: 'send', by, ...named(courier) });
    if (by === 'courier' || wrong.some((w) => Object.values(w).some(Boolean))) {
      setLeft(Object.fromEntries(parcels.flatMap((_, i) => ['carrier', 'number', 'url'].map((id) => [`${id}${i}`, true]))));
      setShake((n) => n + 1);
      return haptic([30, 40, 30]);
    }
    const [first, ...more] = parcels.map(({ carrier, number, url }) => ({ carrier: carrier.trim(), ...(number.trim() ? { number: number.trim() } : {}), ...(url.trim() ? { url: url.trim() } : {}) }));
    void act({ do: 'send', by, ...first!, ...(more.length ? { more } : {}) });
  };
  return (
    <form noValidate onSubmit={submit} class="flex flex-col gap-3">
      {!fixing && (
        <div role="radiogroup" aria-label={t('admin.send.who')} class="grid gap-2.5 @2xl:grid-cols-2">
          <ChoiceCard name="by" value="courier" checked={by === 'courier'} onPick={() => setBy('courier')} icon={builtIn['two-wheeler-outline-rounded']} title={t('admin.send.courier')} detail={t(from.length > 1 ? 'admin.send.courierBoth' : 'admin.send.courierText')} />
          <ChoiceCard name="by" value="carrier" checked={by === 'carrier'} onPick={() => setBy('carrier')} icon={builtIn['local-shipping-outline-rounded']} title={t('admin.send.carrier')} detail={t('admin.send.carrierText')} />
        </div>
      )}
      {summaryOn && !fixing && (
        <Reveal open={by === 'courier'} class={by === 'courier' ? '' : '-mb-3'}>
          <div class="pt-2">
            <CourierName value={courier} onInput={setCourier} shake={shake} i18n={i18n} />
          </div>
        </Reveal>
      )}
      <Reveal open={by === 'carrier'} class={by === 'carrier' ? '' : '-mb-3'}>
        <div class="flex flex-col gap-4 pt-2">
          {from.map((place, i) => (
            <div key={place} class="grid gap-3 @2xl:grid-cols-2">
              {from.length > 1 && <span class="text-title-s font-medium @2xl:col-span-2">{t('admin.carrier.from', { place: nameOf(places, place, t) })}</span>}
              <Field label={t('admin.carrier.name')} maxLength={40} required {...field(i, 'carrier')} />
              <Field label={t('admin.carrier.number')} maxLength={40} {...field(i, 'number')} />
              <div class="@2xl:col-span-2">
                <Field label={t('admin.carrier.url')} maxLength={300} hint={i ? undefined : t('admin.carrier.urlHint')} {...field(i, 'url')} />
              </div>
            </div>
          ))}
        </div>
      </Reveal>
      <Button type="submit" variant="inverse" busy={busy} class="w-full rounded-full tracking-[0.12em] uppercase sm:w-auto sm:self-start">
        {t(fixing ? 'admin.carrier.fix' : 'admin.send.do')}
      </Button>
    </form>
  );
}

/** The link just made for a courier. It is shown this once: only a new one can be made later. */
function CourierLink({ order, secret, i18n: { t, href } }: { order: ShopOrder; secret: string; i18n: I18n }) {
  const link = `${location.origin}${href('/courier/')}#${secret}`;
  return (
    <div class="flex animate-pop-in flex-col gap-3 rounded-2xl bg-tertiary-container p-4 text-on-tertiary-container">
      <p class="flex items-start gap-3 text-body-m">
        <SvgIcon name="link-rounded" class="size-5 shrink-0" />
        <span>
          <b class="font-medium">{t('admin.link.title')}</b> {t('admin.link.text')}
        </span>
      </p>
      <div class="flex items-center gap-2">
        <a href={whatsApp(t('admin.link.message', { order: orderNumber(order.orderId), link }))} target="_blank" rel="noopener noreferrer" data-ripple class="state-layer press-morph inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full bg-tertiary px-5 text-label-l font-medium text-on-tertiary">
          <SvgIcon name="whatsapp" class="size-5 shrink-0" />
          {t('admin.link.share')}
        </a>
        <ToolButton icon="content-copy-outline-rounded" label={t('admin.copyLink')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(link)} />
      </div>
    </div>
  );
}

/** Why there is nothing to press here. */
function Reading({ children }: { children: ComponentChildren }) {
  return (
    <p class="flex items-start gap-2.5 text-body-m text-on-surface-variant">
      <SvgIcon name="visibility-outline-rounded" class="mt-0.5 size-5 shrink-0" />
      {children}
    </p>
  );
}

function NextStep({ order, places, mine, i18n, facts, fresh, courier, busy, act, may }: { order: ShopOrder; places: Place[]; mine?: string; i18n: I18n; facts: Record<string, ReorderFacts>; fresh: boolean; courier?: string; busy: boolean; act: Act; may: May }) {
  const { t, l, date, money, intl } = i18n;
  /** The name of another courier it is given to. */
  const [another, setAnother] = useState('');
  const [refused, refuse] = useState(0);
  const [early, setEarly] = useState(false);
  const parts = places.length > 1 ? partsOf(order) : [];
  /** Packed place by place, or still partly somewhere else for this person. */
  const split = parts.length > 1;
  const theirs = !mine || (!split && (parts[0]?.place ?? mine) === mine);
  const count = order.items.reduce((n, i) => n + i.quantity, 0);
  const late = lateBy(order);
  const due = receiptOf(order);
  /** One for each parcel, when it left from several places. */
  const carriers = new Intl.ListFormat(intl).format([...new Set(order.tracking ? [order.tracking, ...(order.tracking.more ?? [])].map((p) => p.carrier) : [])]);
  const at = order.history?.at(-1)?.at;
  const reason = cancelReasons.find((r) => r.id === order.cancelledBecause);
  /** What the courier said when it was not delivered. */
  const trouble = order.status === 'SHIPPED' ? order.handover?.problem : undefined;
  const why = courierProblems.find((p) => p.id === trouble?.why);
  const [title, text] = (() => {
    switch (order.status) {
      case 'PENDING_PAYMENT':
        return [t('admin.next.wait'), order.holdUntil ? t('admin.next.waitUntil', { time: date(order.holdUntil, true) }) : t('admin.next.waitText')];
      case 'PAID':
      case 'CONFIRMED':
        return [t('admin.next.pack', { count }), t(split ? 'admin.next.packSplit' : 'admin.next.packText')];
      case 'PACKED':
        return [t('admin.next.send'), t('admin.next.sendText')];
      case 'SHIPPED':
        return [t(order.handover ? 'admin.next.courier' : 'admin.next.carrier', { carrier: carriers }), t(order.handover ? 'admin.next.courierText' : 'admin.next.carrierText')];
      case 'DELIVERED':
        return [t('admin.next.done'), t(order.handover && !order.handover.by ? 'admin.next.doneCode' : 'admin.next.doneShop', { date: at ? date(at, true) : '' })];
      default:
        return [t('admin.next.cancelled'), [reason ? l(reason.label) : t('admin.next.ranOut'), order.refundedAt && t('admin.money.back', { date: date(order.refundedAt) }), order.depositKept && t('admin.deposit.kept', { amount: money(String(due.sum.amount), due.sum.currency) })].filter(Boolean).join('. ')];
    }
  })();
  return (
    <section aria-labelledby="next-title" class="@container flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.75rem] bg-surface-container-low p-4 sm:p-6">
      <Work scene={sceneOf(order)} photos={photosOf(order.items, facts)} order={order} i18n={i18n} fresh={fresh}>
        <div class="flex flex-col gap-1.5">
          {late && (
            <p class="flex w-fit items-center gap-1.5 rounded-full bg-error-container px-3 py-1 text-label-l font-medium text-on-error-container">
              <SvgIcon name="schedule-outline-rounded" class="size-4" />
              {t('order.lateDue', { date: date(late.toISOString()) })}
            </p>
          )}
          {asksToCancel(order) && (
            <p class="flex w-fit items-start gap-2 rounded-2xl bg-error-container px-3 py-2 text-body-m font-medium text-on-error-container">
              <SvgIcon name="undo-rounded" class="mt-0.5 size-4 shrink-0" />
              {t(moneyIn(order) ? 'admin.cancelAskedPaid' : 'admin.cancelAsked', { date: date(order.cancelAsked!, true) })}
            </p>
          )}
          {trouble && (
            <p class="flex w-fit items-start gap-2 rounded-2xl bg-error-container px-3 py-2 text-body-m font-medium text-on-error-container">
              <SvgIcon name="error-outline-rounded" class="mt-0.5 size-4 shrink-0" />
              {t(why ? 'admin.problem' : 'admin.problem.locked', { why: why ? l(why.label) : '', date: date(trouble.at, true) })}
            </p>
          )}
          <h2 id="next-title" class="font-display text-headline-m leading-tight">
            {title}
          </h2>
          <p class="max-w-prose text-body-m text-on-surface-variant">{text}</p>
          {due.state === 'due' && order.status !== 'PENDING_PAYMENT' && <p class="text-body-m font-medium">{t('admin.collect', { amount: money(String(due.sum.amount), due.sum.currency) })}</p>}
        </div>
      </Work>
      {order.depositKept && may({ do: 'refund' }) && (
        <AskFirst label={t('admin.deposit.return', { amount: money(String(due.sum.amount), due.sum.currency) })} question={t('admin.deposit.returnSure', { amount: money(String(due.sum.amount), due.sum.currency) })} keep={t('admin.notYet')} yes={t('admin.deposit.returnYes')} busy={busy} onYes={() => void act({ do: 'refund' })} />
      )}
      {!may({ do: 'pack' }) && ['PAID', 'CONFIRMED', 'PACKED', 'SHIPPED'].includes(order.status) && <Reading>{t('admin.reading')}</Reading>}
      {parts.length > 0 && ['PAID', 'CONFIRMED'].includes(order.status) && <PackPlaces key={parts.map((p) => p.place).join()} order={order} parts={parts} places={places} mine={mine} facts={facts} may={may({ do: 'pack' })} busy={busy} act={act} i18n={i18n} />}
      {may({ do: 'pack' }) && theirs && !split && ['PAID', 'CONFIRMED'].includes(order.status) && (
        <div>
          <Reveal open={!early}>
            <div class="flex flex-wrap items-center gap-2">
              <Button type="button" variant="inverse" busy={busy} onClick={() => void act({ do: 'pack' })} class="flex-1 rounded-full whitespace-nowrap tracking-[0.12em] uppercase sm:flex-none">
                {t('admin.pack')}
              </Button>
              <Button type="button" variant="text" onClick={() => setEarly(true)} class="flex-1 whitespace-nowrap text-on-surface-variant sm:flex-none">
                {t('admin.sendNow')}
              </Button>
            </div>
          </Reveal>
          <Reveal open={early}>
            <SendForm order={order} places={places} i18n={i18n} busy={busy} act={act} />
          </Reveal>
        </div>
      )}
      {may({ do: 'pack' }) && order.status === 'PACKED' && (
        <>
          <SendForm order={order} places={places} i18n={i18n} busy={busy} act={act} />
          {parts.some((p) => !mine || mine === p.place) && (
            <div class="flex flex-wrap gap-x-2">
              {parts.filter((p) => !mine || mine === p.place).map((p) => (
                <NotPacked key={p.place} label={split ? t('admin.unpackPart', { place: nameOf(places, p.place, t) }) : t('admin.unpack')} busy={busy} onClick={() => void act({ do: 'unpack', ...(split ? { place: p.place } : {}) })} />
              ))}
            </div>
          )}
        </>
      )}
      {may({ do: 'pack' }) && order.status === 'SHIPPED' && (
        <>
          {courier && <CourierLink order={order} secret={courier} i18n={i18n} />}
          <div class="flex flex-col gap-1">
            <AskFirst label={t('admin.arrived')} question={t(order.handover ? 'admin.arrivedCode' : due.state === 'due' ? 'admin.arrivedCash' : 'admin.arrivedSure')} keep={t('admin.notYet')} yes={t('admin.arrivedYes')} busy={busy} onYes={() => void act({ do: 'deliver' })} />
            {order.handover ? (
              <AskFirst label={t('admin.newCourier')} question={t('admin.newCourierSure')} keep={t('common.cancel')} yes={t('admin.newCourierYes')} busy={busy} onYes={() => (nameTaken(another) ? void act({ do: 'send', by: 'courier', ...named(another) }) : (refuse((n) => n + 1), haptic([30, 40, 30])))}>
                {summaryOn && <CourierName value={another} onInput={setAnother} shake={refused} i18n={i18n} />}
              </AskFirst>
            ) : (
              <>
                <Reveal open={!early}>
                  <button type="button" data-ripple onClick={() => setEarly(true)} class="state-layer press-morph -ml-3 inline-flex h-10 items-center rounded-full px-3 text-label-l font-medium underline underline-offset-4">
                    {t('admin.carrier.fixOpen')}
                  </button>
                </Reveal>
                <Reveal open={early}>
                  <SendForm order={order} places={places} i18n={i18n} busy={busy} act={async (a) => (await act(a)) && (setEarly(false), true)} />
                </Reveal>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** A return under way, with the steps that can follow. */
function ReturnWork({ ret, order, places, mine, i18n, icons, facts, busy, act, may }: { ret: OrderReturn; order: ShopOrder; places: Place[]; mine?: string; i18n: I18n; icons: StatusIcons; facts: Record<string, ReorderFacts>; busy: boolean; act: Act; may: May }) {
  const { t, l, money, intl } = i18n;
  const [how, setHow] = useState('');
  const [why, setWhy] = useState('');
  const [shake, setShake] = useState({ how: 0, why: 0 });
  const [missing, setMissing] = useState({ how: false, why: false });
  const [resell, setResell] = useState(true);
  const [shelf, setShelf] = useState(mine ?? order.places?.[0] ?? MAIN);
  const step = returnStep(ret.status)!;
  const by = refundBy(order, ret);
  const forward = ret.status === 'REQUESTED' ? 'ACCEPTED' : ret.status === 'ACCEPTED' ? 'RECEIVED' : ret.outcome === 'refund' ? 'REFUNDED' : 'EXCHANGED';
  const last = !returnStep(forward)!.next.length;
  const allowed = may({ do: 'return', return: ret.id, status: forward });
  const sellable = ret.items.some((i) => reasonById(i.reason)?.resell !== false);
  const send = (status: string, note = '') => void act({ do: 'return', return: ret.id, status, ...(note.trim() ? { note: note.trim() } : {}), ...(last && !resell ? { resell: false } : {}), ...(places.length > 1 && (last || mine) ? { place: mine ?? shelf } : {}) });
  const need = (field: 'how' | 'why', value: string, status: string) => {
    if (value.trim()) return send(status, value);
    setMissing((now) => ({ ...now, [field]: true }));
    setShake((now) => ({ ...now, [field]: now[field] + 1 }));
    haptic([30, 40, 30]);
  };
  const type = (field: 'how' | 'why', set: (v: string) => void) => (v: string) => (set(v), v.trim() && setMissing((now) => ({ ...now, [field]: false })));
  return (
    <section class="@container flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.75rem] bg-surface-container-low p-4 sm:p-6">
      <Work scene={sceneOfReturn(ret)} photos={photosOf(ret.items, facts)} i18n={i18n}>
        <div class="flex min-w-0 flex-col gap-1">
          <span class={`flex items-center gap-2 ${LABEL}`}>
            <SvgIcon body={icons[step.icon]} class="size-5 shrink-0" />
            {t('return.badge', { step: l(step.label) })}
          </span>
          <h2 class="font-display text-headline-s leading-tight">{t(`admin.return.${ret.status}.${ret.outcome}`)}</h2>
          {ret.refund && (
            <p class="text-body-m font-medium">
              {t('admin.return.owed', { amount: money(ret.refund.amount, ret.refund.currency) })} {by && t('return.payBy', { date: new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'long' }).format(by) })}
            </p>
          )}
        </div>
      </Work>
      <ul class="flex flex-col gap-2">
        {ret.items.map((i) => (
          <li key={`${i.productId}|${i.color}|${i.size}`} class="flex flex-col rounded-xl bg-surface p-3 text-body-m">
            <span class="font-medium">{returnLine(i, order, facts, i18n)}</span>
            <span class="text-on-surface-variant">{l(reasonById(i.reason)?.label)}</span>
          </li>
        ))}
      </ul>
      {ret.note && <p class="border-l-2 border-outline-variant pl-3 text-body-m whitespace-pre-line italic">{ret.note}</p>}
      {ret.status !== 'RECEIVED' && <p class="text-body-m text-on-surface-variant">{t(`admin.return.sendBack.${ret.sendBack}`)}</p>}
      {!allowed && <Reading>{t(may({ do: 'pack' }) ? 'admin.refunder' : 'admin.reading')}</Reading>}
      {allowed && forward === 'ACCEPTED' && <Field label={t('admin.return.how')} value={how} onInput={type('how', setHow)} maxLength={NOTE_LENGTH} hint={t('admin.return.howHint')} error={missing.how ? t('admin.return.howMissing') : ''} shake={shake.how} />}
      {allowed && last && sellable && (
        <div class="flex items-center justify-between gap-4">
          <span class="text-body-m">{t('admin.return.resell')}</span>
          <Switch checked={resell} onChange={setResell} label={t('admin.return.resell')} />
        </div>
      )}
      {allowed && last && sellable && resell && !mine && places.length > 1 && (
        <div class="sm:max-w-80">
          <SelectField label={t('admin.return.where')} value={shelf} options={places.map((p) => ({ value: p.id, label: nameOf(places, p.id, t) }))} onChange={setShelf} i18n={i18n} />
        </div>
      )}
      {allowed && (
        <Button type="button" variant="inverse" busy={busy} onClick={() => (forward === 'ACCEPTED' ? need('how', how, forward) : send(forward))} class="w-full rounded-full tracking-[0.12em] uppercase sm:w-auto sm:self-start">
          {t(`admin.return.do.${forward}`)}
        </Button>
      )}
      {may({ do: 'return', return: ret.id, status: 'REFUSED' }) && step.next.includes('REFUSED') && (
        <AskFirst label={t('admin.return.refuse')} question={t('admin.return.refuseSure')} keep={t('common.cancel')} yes={t('admin.return.refuse')} busy={busy} onYes={() => need('why', why, 'REFUSED')}>
          <div class="pt-2">
            <Field label={t('admin.return.why')} value={why} onInput={type('why', setWhy)} maxLength={NOTE_LENGTH} error={missing.why ? t('admin.return.whyMissing') : ''} shake={shake.why} />
          </div>
        </AskFirst>
      )}
    </section>
  );
}

function Money({ order, cash, icons, i18n: { t, l, money, date, ago }, busy, act, may }: { order: ShopOrder; /** What was collected for it, until it reached the shop. */ cash?: Kept['cash']; icons: StatusIcons; i18n: I18n; busy: boolean; act: Act; may: May }) {
  const { state, sum, method, paidAt, first, reference, refunds } = receiptOf(order);
  const when = order.refundedAt ?? paidAt ?? (order.depositKept ? order.history?.at(-1)?.at : undefined);
  const way = method ? paymentMethod(method) : undefined;
  return (
    <Card title={t('admin.money')} delay={120}>
      <div class="flex items-center gap-3">
        <IconCircle body={way ? icons[way.icon] : builtIn['payments-outline-rounded']} tone={state === 'paid' ? 'inverse' : 'sand'} />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="text-body-l font-medium">{t(order.refundedAt ? 'admin.money.given' : order.depositKept ? 'admin.money.kept' : `admin.money.${state}`)}</span>
          <span class="text-body-m text-on-surface-variant">{[way && l(way.label), when && date(when, true)].filter(Boolean).join(' · ')}</span>
        </span>
        <span class="font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{money(String(sum.amount), sum.currency)}</span>
      </div>
      {cash && (
        <div class="flex animate-rise-in flex-col gap-2 rounded-2xl bg-secondary-container p-3.5 text-on-secondary-container">
          <p class="flex items-start gap-3 text-body-m">
            <SvgIcon name={cash.carrier ? 'local-shipping-outline-rounded' : 'two-wheeler-outline-rounded'} class="size-6 shrink-0" />
            <span class="flex min-w-0 flex-col">
              <span class="font-medium">{t('admin.cashWith', { name: cash.who ?? t('summary.cash.someone') })}</span>
              <span>{t('admin.cashSince', { amount: money(String(cash.amount), cash.currency), ago: ago(cash.since) })}</span>
            </span>
          </p>
          {may({ do: 'cash' }) && (
            <Button type="button" variant="inverse" class="rounded-full" busy={busy} onClick={() => void act({ do: 'cash' })}>
              {t('admin.cashIn')}
            </Button>
          )}
        </div>
      )}
      {promoLine(order, t, (n) => money(String(n / 100), order.currency)).map(([label, value]) => (
        <p key={label} class="flex justify-between gap-3 text-body-m">
          <span>{label}</span>
          <span class="whitespace-nowrap tabular-nums">{value}</span>
        </p>
      ))}
      {first && state !== 'cancelled' && (
        <p class="flex justify-between gap-3 border-t border-outline-variant/50 pt-3 text-body-m">
          <span class="flex min-w-0 flex-col">
            <span>{t('admin.money.first')}</span>
            <span class="text-label-m text-on-surface-variant">{[l(paymentMethod(first.method)?.label), date(first.at!, true)].join(' · ')}</span>
          </span>
          <span class="whitespace-nowrap tabular-nums">{money(String(first.amount), first.currency)}</span>
        </p>
      )}
      {refunds?.map((r) => (
        <p key={r.at} class="flex justify-between gap-3 text-body-m">
          <span>{t('admin.money.back', { date: date(r.at) })}</span>
          <span class="tabular-nums">{money(String(r.amount), r.currency)}</span>
        </p>
      ))}
      {reference && (
        <p class="flex flex-col text-label-m text-on-surface-variant">
          {t('admin.money.reference')} <span class="break-all">{reference}</span>
        </p>
      )}
    </Card>
  );
}

function Tell({ order, i18n: { t, locale, intl } }: { order: ShopOrder; i18n: I18n }) {
  const [own, setOwn] = useState(false);
  const said = byHand(order, locale);
  if (!said) return null;
  const names = new Intl.DisplayNames([intl], { type: 'language' });
  const name = (id: string) => names.of(id) ?? id;
  const option = (id: string) => ({ id, label: name(id).replace(/^./, (c) => c.toLocaleUpperCase(intl)) });
  const shown = own || !said.reading ? said.locale : locale;
  return (
    <Card title={t('admin.tell')} delay={160}>
      {said.reading && <Segments value={shown} label={t('admin.tell.read')} options={[option(locale), option(said.locale)]} onChange={(id) => setOwn(id === said.locale)} />}
      <p key={shown} lang={shown} class="animate-fade-in rounded-2xl rounded-tl-sm bg-surface-container p-3.5 text-body-m break-words">
        {own || !said.reading ? said.text : said.reading}
      </p>
      {said.reading && (
        <p class="flex items-start gap-2.5 text-body-m text-on-surface-variant">
          <SvgIcon name="language-rounded" class="mt-0.5 size-5 shrink-0" />
          {t('admin.tell.language', { language: name(said.locale) })}
        </p>
      )}
      {said.automatic && <p class="text-body-m text-on-surface-variant">{t('admin.tell.automatic', { channel: said.automatic })}</p>}
      <div class="flex items-center gap-2">
        {said.link ? (
          <a href={said.link} target="_blank" rel="noopener noreferrer" data-ripple class="state-layer press-morph inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-full border border-outline-variant px-4 text-label-l font-medium">
            <SvgIcon name="whatsapp" class="size-5 shrink-0" />
            {t('admin.tell.whatsapp')}
          </a>
        ) : (
          <p class="flex-1 text-body-m text-on-surface-variant">{t('admin.tell.noPhone')}</p>
        )}
        <ToolButton icon="content-copy-outline-rounded" label={t('admin.tell.copy')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(said.text)} />
      </div>
    </Card>
  );
}

function Cancel({ order, i18n: { t, l, money }, busy, act, may }: { order: ShopOrder; i18n: I18n; busy: boolean; act: Act; may: May }) {
  const reasons = cancelReasons.filter((r) => r.when.includes(order.status));
  /** What the customer or the courier said comes first. */
  const likely = asksToCancel(order) ? 'asked' : courierProblems.find((p) => p.id === order.handover?.problem?.why)?.cancel;
  const [reason, setReason] = useState((reasons.find((r) => r.id === likely) ?? reasons[0])?.id ?? '');
  /** Whether what is already paid was given back; false when it is kept, where that may be. */
  const [refunded, setRefunded] = useState<boolean>();
  const [asked, setAsked] = useState(false);
  if (!canCancel(order)) return null;
  if (!may({ do: 'cancel', reason })) return may({ do: 'pack' }) ? <Reading>{t('admin.cancelRefunder')}</Reading> : null;
  const paid = moneyIn(order);
  const { first, sum: all } = receiptOf(order);
  const sum = first ?? all;
  const keepable = mayKeep(order, reasons.find((r) => r.id === reason));
  const said = refunded || (refunded === false && keepable);
  return (
    <div class="px-1">
      <AskFirst
        label={t('admin.cancel')}
        question={t('admin.cancelSure')}
        keep={t('admin.cancelKeep')}
        yes={t('admin.cancel')}
        busy={busy}
        onYes={() => (paid && !said ? (setAsked(true), haptic([30, 40, 30])) : void act({ do: 'cancel', reason, ...(paid ? { refunded } : {}) }))}
      >
        <div role="radiogroup" aria-label={t('admin.cancelSure')} class="flex flex-wrap gap-2">
          {reasons.map((r) => (
            <Chip key={r.id} name="cancel" value={r.id} label={l(r.label)} checked={reason === r.id} onPick={() => (setReason(r.id), setRefunded(undefined), setAsked(false))} />
          ))}
        </div>
        {paid && keepable && (
          <div class="flex flex-col gap-3 rounded-2xl bg-surface-container-low p-3.5">
            <span class="text-body-m">{t('admin.deposit.paid', { amount: money(String(sum.amount), sum.currency) })}</span>
            <div role="radiogroup" aria-label={t('admin.deposit.pick')} class="flex flex-wrap gap-2">
              <Chip name="deposit" value="keep" label={t('admin.deposit.keep')} checked={refunded === false} onPick={() => (setRefunded(false), setAsked(false))} />
              <Chip name="deposit" value="back" label={t('admin.deposit.back')} checked={refunded === true} onPick={() => (setRefunded(true), setAsked(false))} />
            </div>
            <Reveal open={refunded === false}>
              <p class="text-body-m text-on-surface-variant">{t('admin.deposit.later')}</p>
            </Reveal>
            {asked && <Notice tone="error">{t('admin.deposit.pick')}</Notice>}
          </div>
        )}
        {paid && !keepable && (
          <div class="flex flex-col gap-2 rounded-2xl bg-surface-container-low p-3.5">
            <div class="flex items-center justify-between gap-4">
              <span class="text-body-m">{t('admin.cancelRefund', { amount: money(String(sum.amount), sum.currency) })}</span>
              <Switch checked={!!refunded} onChange={(on) => (setRefunded(on), setAsked(false))} label={t('admin.cancelRefund', { amount: money(String(sum.amount), sum.currency) })} />
            </div>
            {asked && <Notice tone="error">{t('admin.cancelRefundFirst')}</Notice>}
          </div>
        )}
      </AskFirst>
    </div>
  );
}

export function AdminOrder({ order, api, can, places, mine, i18n, icons, facts, courier, onBack, onChange, onRefused }: Props) {
  const { t, l, date } = i18n;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const top = useRef<HTMLElement>(null);
  /** A step was just taken here, which its picture celebrates. */
  const [fresh, setFresh] = useState(false);
  const [did, setDid] = useState<Record<string, Kept['done'][number]>>({});
  const [cash, setCash] = useState<Kept['cash']>();
  /** Moves on when the cash is in, which the order itself does not show. */
  const [asked, askAgain] = useState(0);
  /** Its pieces are shown place by place while it is packed. */
  const parted = places.length > 1 && ['PAID', 'CONFIRMED'].includes(order.status) && !order.returns?.length && partsOf(order).length > 1;
  /** What was done between its steps: a part packed, or pieces brought over. */
  const [between, setBetween] = useState<{ at: string; do: string }[]>([]);
  const may: May = (action) => can.includes(needed(action, moneyIn(order)));
  // Who did what is beside the order, never on it: the customer gets the order as it is.
  const moves = (order.history?.length ?? 0) + (order.returns ?? []).reduce((n, r) => n + r.history.length, 0);
  useEffect(() => void api.done(order.orderId).then(({ done, cash }) => (setCash(cash), setDid(Object.fromEntries(done.map((d) => [d.at, d]))), setBetween(done.flatMap((d) => (d.do && PARTLY.includes(d.do) ? [{ at: d.at, do: d.do }] : [])))), () => undefined), [order.orderId, moves, asked, JSON.stringify(order.held)]);
  const act: Act = async (action) => {
    setBusy(true);
    setError('');
    try {
      const done = await api.act(order, action);
      if (action.do === 'cash') askAgain((n) => n + 1);
      else setFresh(true);
      onChange(done.order, done.courier);
      haptic([10, 40, 10]);
      return true;
    } catch (e) {
      const key = e instanceof AccountError ? e.key : 'auth.error.generic';
      setError(t(key));
      haptic([30, 40, 30]);
      onRefused(e);
      if (key === 'admin.error.changed') {
        const now = await api.search(orderNumber(order.orderId)).then((r) => r.orders.find((o) => o.orderId === order.orderId), () => undefined);
        if (now) onChange(now);
      }
      return false;
    } finally {
      setBusy(false);
      // What came of it is said at the top, which may be out of sight by now.
      if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: 'start' });
    }
  };
  const address = order.shipping?.address;
  const open = (order.returns ?? []).filter((r) => returnStep(r.status)?.next.length);
  const settled = (order.returns ?? []).filter((r) => !returnStep(r.status)?.next.length);
  const steps = [
    ...(order.history ?? []).map((h) => ({ at: h.at, text: l(statusById(h.status)?.label), icon: statusById(h.status)?.icon })),
    ...(order.returns ?? []).flatMap((r) => r.history.map((h) => ({ at: h.at, text: t('return.badge', { step: l(returnStep(h.status)?.label) }), icon: returnStep(h.status)?.icon }))),
    ...between.filter((b) => !(order.history ?? []).some((h) => h.at === b.at)).map((b) => ({ at: b.at, text: b.do === 'pack' && partsOf(order).length < 2 ? l(statusById('PACKED')?.label) : t(`admin.did.${b.do}`), icon: b.do === 'cash' ? undefined : statusById('PACKED')?.icon })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <article ref={top} class="@container/order flex scroll-mt-20 min-w-0 flex-col gap-4 max-lg:pt-3" aria-label={t('order.title', { id: orderNumber(order.orderId) })}>
      <header class="flex flex-wrap items-center gap-x-3 gap-y-1">
        {onBack && <StepBack label={t('admin.orders')} onClick={onBack} />}
        <span class="font-display text-headline-s">{t('order.title', { id: orderNumber(order.orderId) })}</span>
        <StatusBadge order={order} i18n={i18n} icons={icons} />
        {order.guest && (
          <span data-tooltip={t('admin.guestTip')} class="inline-flex h-8 items-center gap-1.5 rounded-full border border-outline-variant px-3 text-label-l font-medium">
            <SvgIcon name="person-outline-rounded" class="size-4" />
            {t('admin.guest')}
          </span>
        )}
        <span class="text-body-m text-on-surface-variant">{t('order.placed', { date: date(order.createdAt, true) })}</span>
      </header>
      {error && <Notice tone="error">{error}</Notice>}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @3xl/order:grid-cols-[minmax(0,1fr)_minmax(17rem,21rem)]">
        <div class="flex min-w-0 flex-col gap-4">
          {open.map((ret) => (
            <ReturnWork key={`${ret.id}${ret.status}`} ret={ret} order={order} places={places} mine={mine} i18n={i18n} icons={icons} facts={facts} busy={busy} act={act} may={may} />
          ))}
          {!open.length && <NextStep key={order.status} order={order} places={places} mine={mine} i18n={i18n} facts={facts} fresh={fresh} courier={courier} busy={busy} act={act} may={may} />}
          {!parted && (
            <section class="flex min-w-0 flex-col gap-3">
              <h3 class={`px-1 ${LABEL}`}>{t('courier.items')}</h3>
              <PieceList items={order.items} facts={facts} i18n={i18n} />
            </section>
          )}
          {may({ do: 'pack' }) && <Tell order={order} i18n={i18n} />}
          {settled.length > 0 && (
            <Card title={t('admin.settled')}>
              <ul class="flex flex-col gap-2">
                {settled.map((r) => (
                  <li key={r.id} class="flex flex-col text-body-m">
                    <span class="font-medium">{l(returnStep(r.status)?.label)}</span>
                    <span class="text-on-surface-variant">{r.items.map((i) => returnLine(i, order, facts, i18n)).join(' · ')}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div class="flex min-w-0 flex-col gap-4">
          {address && (
            <AddressPanel id="customer" heading="h3" address={address} i18n={i18n} label={t('admin.customer')}>
              {address.phone && (
                <a href={whatsApp('', address.phone)} target="_blank" rel="noopener noreferrer" data-ripple class={`${panelAction} border border-on-night/40`}>
                  <SvgIcon name="whatsapp" class="size-5 shrink-0" />
                  WhatsApp
                </a>
              )}
            </AddressPanel>
          )}
          <Money order={order} cash={cash} icons={icons} i18n={i18n} busy={busy} act={act} may={may} />
          <Card title={t('order.history')} delay={200}>
            <ol class="flex flex-col gap-3.5">
              {steps.map((s, i) => (
                <li key={s.at} class="lux-thread" style={{ '--d': i }}>
                  <span class={`relative grid size-9 animate-pop-in place-items-center rounded-full ${i ? 'border border-brand/60 bg-surface text-brand' : 'bg-inverse-surface text-inverse-on-surface ring-2 ring-brand ring-offset-2 ring-offset-surface'}`}>
                    <SvgIcon body={s.icon ? icons[s.icon] : builtIn['payments-outline-rounded']} class="size-5" />
                  </span>
                  <span class="flex min-w-0 flex-col text-body-m">
                    <span class={i ? '' : 'font-medium'}>{s.text}</span>
                    <span class="text-label-m text-on-surface-variant">{[date(s.at, true), did[s.at] && t('admin.by', { name: did[s.at]!.by }), did[s.at]?.with && t('admin.with', { name: did[s.at]!.with! })].filter(Boolean).join(' · ')}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Card>
          <Cancel key={`${order.status}|${order.handover?.problem?.why ?? ''}`} order={order} i18n={i18n} busy={busy} act={act} may={may} />
        </div>
      </div>
    </article>
  );
}
