// Order summaries and the status timeline, driven by src/data/order-statuses.json.
import type { Order } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { returnStep, standing } from '@/lib/returns';
import { orderSteps, statusById } from '@/lib/site-data';
import { SvgIcon } from './SvgIcon';

/** Paths for the icons named in order-statuses.json, passed in by the page. */
export type StatusIcons = Record<string, string>;

/** Short, readable order number: the random suffix of the id. */
export const orderNumber = (id: string) => id.split('-').pop()!.slice(0, 8).toUpperCase();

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
          <span class="font-display text-title-l whitespace-nowrap lining-nums">{cents(order.totalCents)}</span>
          <SvgIcon name="chevron-right-rounded" class="size-5 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-hover:translate-x-1" />
        </span>
      </span>
    </a>
  );
}

/** What an order's status means for this order. */
export function statusNote(order: Order, { t, l }: I18n): string {
  if (order.status === 'CANCELLED' && order.cancelledBecause === 'unpaid') return t('order.unpaid');
  if (order.status === 'SHIPPED' && order.handover) return t('handover.onItsWay');
  if (order.status === 'DELIVERED' && order.handover) return t('handover.done');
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
