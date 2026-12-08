import { useEffect, useState } from 'preact/hooks';
import { accountBackend, AccountError, type Order } from '@/lib/account';
import { createI18n } from '@/lib/i18n';
import { shippingMethods } from '@/lib/site-data';
import { StatusBadge, StatusTimeline, orderNumber, type StatusIcons } from './orders-ui';
import { SvgIcon } from './SvgIcon';
import { IconCircle, LocalPreviewNotice, Notice, PriceBar, Spinner } from './ui';

export default function OrderDetail({ locale, statusIcons, thumbs, localCode }: { locale: string; statusIcons: StatusIcons; thumbs: Record<string, string>; localCode: string }) {
  const i18n = createI18n(locale);
  const { t, l, href, cents, date, size, country } = i18n;
  const [order, setOrder] = useState<Order | null>();
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const placed = typeof location !== 'undefined' && new URLSearchParams(location.search).has('placed');

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('id') ?? '';
    accountBackend().then(async (b) => {
      if (!b) return setUnavailable(true);
      if (!(await b.current())) {
        location.replace(href(`/account/sign-in/?next=${encodeURIComponent(location.pathname + location.search)}`));
        return;
      }
      try {
        const found = id ? await b.getOrder(id) : null;
        if (!found) setError(t('order.error.not-found'));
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
    <a href={href('/account/')} data-ripple class="state-layer press-morph inline-flex h-10 w-fit items-center gap-1 pr-4 pl-2 text-label-l font-medium text-on-surface-variant">
      <SvgIcon name="arrow-back-rounded" class="size-5" />
      {t('order.back')}
    </a>
  );
  if (!order)
    return (
      <div class="flex flex-col gap-4 pt-2">
        {back}
        <Notice tone="error">{error}</Notice>
      </div>
    );

  const method = shippingMethods.find((m) => m.id === order.shipping?.method);
  const a = order.shipping?.address;
  const itemsCents = order.itemsCents ?? order.items.reduce((n, item) => n + item.unitPriceCents * item.quantity, 0);

  return (
    <div class="flex flex-col gap-5 pt-2">
      {back}
      {placed && (
        <div class="flex items-center gap-4 rounded-2xl bg-tertiary-container p-5 text-on-tertiary-container">
          <span class="grid size-12 shrink-0 place-items-center rounded-[16px] bg-tertiary text-on-tertiary">
            <SvgIcon name="check-circle-rounded" />
          </span>
          <span class="flex flex-col">
            <span class="text-title-l font-medium">{t('order.thanks')}</span>
            <span class="text-body-m">{t('order.thanksNote')}</span>
          </span>
        </div>
      )}
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="font-display text-display-s">{t('order.title', { id: orderNumber(order.orderId) })}</h1>
          <p class="text-body-l text-on-surface-variant">{t('order.placed', { date: date(order.createdAt, true) })}</p>
        </div>
        <StatusBadge order={order} i18n={i18n} icons={statusIcons} />
      </div>
      <LocalPreviewNotice i18n={i18n} code={localCode} />

      <div class="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <section class="glass flex flex-col gap-5 rounded-2xl p-5 sm:p-6" aria-labelledby="status-title">
          <h2 id="status-title" class="flex items-center gap-3 text-title-l font-medium">
            <IconCircle name="package-2-outline-rounded" />
            {t('order.status')}
          </h2>
          <StatusTimeline order={order} i18n={i18n} icons={statusIcons} />
          {/* Only https links: the URL comes from the carrier integration. */}
          {order.tracking?.url?.startsWith('https://') && (
            <a
              href={order.tracking.url}
              target="_blank"
              rel="noopener noreferrer"
              data-ripple
              class="state-layer press-morph inline-flex h-12 w-fit items-center gap-2 bg-inverse-surface px-5 text-label-l font-medium text-inverse-on-surface"
            >
              {t('order.trackParcel', { carrier: order.tracking.carrier })} · {order.tracking.number}
              <SvgIcon name="open-in-new-rounded" class="size-5" />
            </a>
          )}
        </section>

        <div class="flex flex-col gap-3">
          <section class="flex flex-col gap-3 rounded-2xl bg-surface-container-low p-3 sm:p-4" aria-labelledby="items-title">
            <h2 id="items-title" class="px-2 pt-2 text-title-l font-medium">{t('order.items')}</h2>
            <ul class="flex flex-col gap-2">
              {order.items.map((item) => (
                <li key={`${item.productId}|${item.color}|${item.size}`} class="flex items-center gap-3 rounded-lg-inc bg-surface-container-lowest p-2.5 pr-4">
                  {thumbs[item.productId] && <img src={thumbs[item.productId]} alt="" width={64} height={64} class="size-16 shrink-0 rounded-md object-cover" />}
                  <span class="flex flex-1 flex-col">
                    <a href={href(`/products/${item.productId}/`)} class="text-title-m font-medium hover:underline">
                      {l(item.name)}
                    </a>
                    <span class="text-body-m text-on-surface-variant">
                      {t('cart.size', { size: size(item.size) })} · {item.quantity} × {cents(item.unitPriceCents)}
                    </span>
                  </span>
                  <span class="text-title-m">{cents(item.unitPriceCents * item.quantity)}</span>
                </li>
              ))}
            </ul>
            <dl class="grid grid-cols-[1fr_auto] gap-y-2 px-2 pb-2 text-body-l">
              <dt>{t('cart.subtotal')}</dt>
              <dd class="text-right">{cents(itemsCents)}</dd>
              {order.shippingCents !== undefined && (
                <>
                  <dt>{t('checkout.shippingCost')}</dt>
                  <dd class="text-right">{order.shippingCents === 0 ? t('checkout.free') : cents(order.shippingCents)}</dd>
                </>
              )}
            </dl>
            <PriceBar label={t('checkout.total')} amount={cents(order.totalCents)} />
          </section>

          {a && (
            <section class="grid gap-4 rounded-2xl bg-surface-container-low p-5 sm:grid-cols-2 sm:p-6">
              <div class="flex flex-col gap-1">
                <h2 class="text-title-m font-medium text-on-surface-variant">{t('order.deliverTo')}</h2>
                <address class="text-body-l not-italic">
                  {a.name}
                  <br />
                  {a.line1}
                  {a.line2 && (
                    <>
                      <br />
                      {a.line2}
                    </>
                  )}
                  <br />
                  {a.postalCode} {a.city}
                  <br />
                  {country(a.country)}
                </address>
              </div>
              {method && (
                <div class="flex flex-col gap-1">
                  <h2 class="text-title-m font-medium text-on-surface-variant">{t('order.method')}</h2>
                  <p class="text-body-l">{l(method.label)}</p>
                  <p class="text-body-m text-on-surface-variant">{t('checkout.days', { from: method.days[0], to: method.days[1] })}</p>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
