// Order summaries and the status timeline, driven by src/data/order-statuses.json.
import type { ComponentChildren } from 'preact';
import type { Order, OrderLine } from '@/lib/account';
import { addressLines, type Address } from '@/lib/address';
import type { I18n } from '@/lib/i18n';
import type { ReorderFacts } from '@/lib/reorder';
import { returnStep, standing } from '@/lib/returns';
import { shop } from '@/lib/shop';
import { cancelReasons } from '@/data/admin.json';
import { orderNumber, orderSteps, statusById } from '@/lib/site-data';
import { SvgIcon } from './SvgIcon';

/** Paths for the icons named in order-statuses.json, passed in by the page. */
export type StatusIcons = Record<string, string>;

export { orderNumber };

export function StatusBadge({ order, i18n, icons }: { order: Order; i18n: I18n; icons: StatusIcons }) {
  const status = statusById(order.status);
  const cancelled = status && status.step < 0;
  return (
    <span
      class={`inline-flex h-8 items-center gap-1.5 rounded-full pr-3 pl-2 text-label-l font-medium ${
        cancelled ? 'bg-error-container text-on-error-container' : 'bg-secondary-container text-on-secondary-container'
      }`}
    >
      {status && <SvgIcon body={icons[status.icon]} class="size-5" />}
      {status ? i18n.l(status.label) : order.status}
    </span>
  );
}

export function OrderRow({ order, i18n, icons, thumbs }: { order: Order; i18n: I18n; icons: StatusIcons; thumbs: Record<string, string> }) {
  const { t, l, href, cents, date } = i18n;
  const count = order.items.reduce((n, item) => n + item.quantity, 0);
  // The latest return that is still under way.
  const back = returnStep(standing(order).findLast((r) => returnStep(r.status)?.next.length)?.status ?? '');
  return (
    <a
      href={href(`/account/order/?id=${encodeURIComponent(order.orderId)}`)}
      data-ripple
      class="state-layer group flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-outline-variant/60 bg-surface p-2.5 pr-4 transition-[translate,box-shadow,border-color] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:-translate-y-0.5 hover:border-outline hover:shadow-[0_14px_28px_-20px_rgb(0_0_0/0.45)]"
    >
      <span class="flex shrink-0 -space-x-5">
        {order.items.slice(0, 3).map((item) =>
          thumbs[item.productId] ? (
            <img key={item.productId} src={thumbs[item.productId]} alt="" width={64} height={64} class="size-16 rounded-md object-cover ring-2 ring-surface-container-lowest" />
          ) : null,
        )}
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="font-display text-title-l">{t('order.title', { id: orderNumber(order.orderId) })}</span>
        <span class="truncate text-body-m text-on-surface-variant">
          {date(order.createdAt)} · {t('common.items', { count })} · {order.items.map((item) => l(item.name)).join(', ')}
        </span>
        {back && (
          <span class="flex items-center gap-1.5 text-label-l">
            <SvgIcon name="replay-rounded" class="size-4 shrink-0" />
            {t('return.badge', { step: l(back.label) })}
          </span>
        )}
      </span>
      {/* On phones the status and total take their own line under the summary. */}
      <span class="flex items-center gap-4 max-sm:w-full max-sm:justify-between">
        <StatusBadge order={order} i18n={i18n} icons={icons} />
        <span class="flex items-center gap-2">
          <span class="font-display text-title-l whitespace-nowrap lining-nums">{order.totalCents !== undefined && cents(order.totalCents)}</span>
          <SvgIcon name="chevron-right-rounded" class="size-5 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-hover:translate-x-1" />
        </span>
      </span>
    </a>
  );
}

/** What an order's status means for this order. */
export function statusNote(order: Order, { t, l, money }: I18n): string {
  const { first } = order.payment ?? {};
  if (order.status === 'CANCELLED' && order.cancelledBecause === 'unpaid') return t('order.unpaid');
  const why = order.status === 'CANCELLED' && cancelReasons.find((r) => r.id === order.cancelledBecause);
  if (why) return `${l(why.told)} ${order.depositKept && first ? t('order.depositKept', { amount: money(first.amount, first.currency) }) : t(order.refundedAt ? 'order.moneyBack' : 'order.notCharged')}`;
  if (order.status === 'CONFIRMED' && first) return t('order.firstIn');
  if (order.status === 'SHIPPED' && order.handover) return t('handover.onItsWay');
  if (order.status === 'DELIVERED' && order.handover && !order.handover.by) return t('handover.done');
  const note = statusById(order.status)?.note;
  return note ? l(note) : '';
}

/** The steps from order-statuses.json in order, with the reached ones filled. */
export function StatusTimeline({ order, i18n, icons }: { order: Order; i18n: I18n; icons: StatusIcons }) {
  const { l, date } = i18n;
  const current = statusById(order.status);
  const when = (id: string) => order.history?.find((h) => h.status === id)?.at;
  if (current && current.step < 0) {
    return (
      <div class="flex items-start gap-4 rounded-lg-inc bg-error-container p-4 text-on-error-container">
        <SvgIcon body={icons[current.icon]} class="size-6 shrink-0" />
        <span class="flex flex-col">
          <span class="text-title-m font-medium">{l(current.label)}</span>
          <span class="text-body-m">{statusNote(order, i18n)}</span>
        </span>
      </div>
    );
  }
  const steps = orderSteps(order.history);
  const reached = current?.step ?? 0;
  return (
    <ol class="flex flex-col">
      {steps.map((s, i) => {
        const done = s.step <= reached;
        const active = s.step === reached;
        const at = when(s.id);
        return (
          <li key={s.id} class="relative flex gap-4 pb-6 last:pb-0" aria-current={active ? 'step' : undefined}>
            {i < steps.length - 1 && (
              <span class={`absolute top-12 bottom-0 left-[1.4rem] w-0.5 rounded-full ${s.step < reached ? 'bg-primary' : 'bg-outline-variant'}`} aria-hidden="true" />
            )}
            <span
              class={`relative grid size-12 shrink-0 place-items-center transition-[border-radius] ${
                active ? 'rounded-[16px] bg-primary text-on-primary' : done ? 'rounded-full bg-primary-container text-on-primary-container' : 'rounded-full border border-outline-variant text-on-surface-variant'
              }`}
            >
              <SvgIcon body={icons[s.icon]} class="size-6" />
            </span>
            <span class={`flex flex-col pt-1.5 ${done ? '' : 'opacity-60'}`}>
              <span class="text-title-m font-medium">{l(s.label)}</span>
              {active && <span class="text-body-m text-on-surface-variant">{statusNote(order, i18n)}</span>}
              {at && <span class="text-label-m text-on-surface-variant">{date(at, true)}</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** How far an order has come, one stretch for each step; nothing once it is cancelled. */
export function StepLine({ order, i18n: { l }, class: className = 'gap-1.5', rest = 'bg-outline-variant/60', done = 'bg-brand', tips }: { order: Pick<Order, 'status' | 'history'>; i18n: I18n; class?: string; rest?: string; done?: string; tips?: boolean }) {
  const now = statusById(order.status);
  if (!now || now.step < 0) return null;
  return (
    <span role="img" aria-label={l(now.label)} class={`flex ${className}`}>
      {orderSteps(order.history).map((s, i) => (
        <span key={s.id} class={`h-1 flex-1 overflow-hidden rounded-full ${rest}`} data-tooltip={tips ? l(s.label) : undefined}>
          {s.step <= now.step && <span class={`lux-step block h-full rounded-full ${done}`} style={{ animationDelay: `${300 + i * 110}ms` }} />}
        </span>
      ))}
    </span>
  );
}

/** Who a parcel goes to and where, with a call and the way there one tap away. */
export function AddressPanel({ id, address: a, i18n: { t, country }, label, number, heading: Heading = 'h1', children }: { id: string; heading?: 'h1' | 'h3'; address: Address; i18n: I18n; label: string; number?: string; children?: ComponentChildren }) {
  // On few lines, so what comes after it stays in view on a small phone. The
  // country only when it is not the shop's own, which everyone here knows.
  const street = addressLines({ ...a, landmark: undefined }).join(', ');
  const lines = [street, a.landmark && t('address.near', { place: a.landmark }), a.country !== shop.country && country(a.country)].filter((line): line is string => !!line);
  const place = [...addressLines(a), country(a.country)].join(', ');
  return (
    <section aria-labelledby={id} class="lux-stats relative isolate flex min-w-0 animate-rise-in flex-col gap-3 overflow-clip rounded-[1.75rem] p-4 text-on-night sm:gap-4 sm:p-6">
      <div class="flex items-center justify-between gap-3 text-label-m tracking-[0.2em] text-on-night/70 uppercase">
        <span>{label}</span>
        {number && <span>{number}</span>}
      </div>
      <div class="flex flex-col gap-1.5">
        <Heading id={id} class="font-display text-headline-l leading-tight text-balance break-words">
          {a.name}
        </Heading>
        <address class="text-body-l text-on-night/85 not-italic">
          {lines.map((line) => (
            <span key={line} class="block">
              {line}
            </span>
          ))}
        </address>
      </div>
      <div class="flex flex-wrap gap-2">
        {a.phone && (
          <a href={`tel:${a.phone}`} data-ripple class={`${panelAction} bg-on-night text-night`} aria-label={`${t('courier.call')} ${a.phone}`}>
            <SvgIcon name="call-outline-rounded" class="size-5 shrink-0" />
            {t('courier.call')}
          </a>
        )}
        {children}
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`} target="_blank" rel="noopener noreferrer" data-ripple class={`${panelAction} ${a.phone ? 'border border-on-night/40' : 'bg-on-night text-night'}`}>
          <SvgIcon name="directions-outline-rounded" class="size-5 shrink-0" />
          {t('courier.directions')}
        </a>
      </div>
    </section>
  );
}
/** A round-ended action on the dark address panel. */
export const panelAction = 'state-layer press-morph inline-flex h-11 flex-auto items-center justify-center gap-2 rounded-full px-4 text-label-l font-medium whitespace-nowrap';

/** What is in a parcel, to check it against: photo, colour, size and how many. */
export function PieceList({ items, facts, i18n: { t, l } }: { items: Omit<OrderLine, 'unitPriceCents'>[]; facts: Record<string, ReorderFacts>; i18n: I18n }) {
  return (
    <ul class="flex flex-col gap-2">
      {items.map((item) => {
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
  );
}
