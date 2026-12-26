// The document an order prints or saves as: a receipt once it is paid, an
// order summary before that. It is on the page all along but only shows on
// paper, where it takes the place of everything else (global.css, "Printing").
// Sums are the ones kept with the order, in the shop's currency, and what was
// paid in the currency it was paid in: never converted at today's rate.
import { useEffect } from 'preact/hooks';
import type { Order } from '@/lib/account';
import { orderMethod } from '@/lib/delivery-areas';
import type { I18n } from '@/lib/i18n';
import { currencyDisplay } from '@/lib/market';
import { paymentMethod } from '@/lib/payments';
import { receiptOf, type Sum } from '@/lib/receipt';
import type { ReorderFacts } from '@/lib/reorder';
import { shop } from '@/lib/shop';
import { addressText } from './address-form';
import { orderNumber } from './orders-ui';
import { promoLine } from './PromoCode';

const LABEL = 'text-[7.5pt] leading-[11pt] tracking-[0.16em] text-on-surface-variant uppercase';
/** Seller, customer and order; the totals further down keep to the last one. */
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)] gap-x-[6mm]';
const ROW = 'flex justify-between';
const NUMBER = 'pl-[5mm] text-right whitespace-nowrap lining-nums tabular-nums';

export function Receipt({ order, i18n, facts, emblem }: { order: Order; i18n: I18n; facts: Record<string, ReorderFacts>; emblem: string }) {
  const { t, l, intl, date, sizeLabel } = i18n;
  const receipt = receiptOf(order);
  const { state } = receipt;
  const number = orderNumber(order.orderId);
  const title = t(state === 'paid' ? 'receipt.title' : 'receipt.summary');
  const sum = ({ amount, currency }: Sum) => new Intl.NumberFormat(intl, { style: 'currency', currency, currencyDisplay: currencyDisplay(currency) }).format(amount);
  const cents = (value: number) => sum({ amount: value / 100, currency: order.currency });
  const count = order.items.reduce((n, item) => n + item.quantity, 0);
  const itemsCents = order.itemsCents ?? order.items.reduce((n, item) => n + item.unitPriceCents * item.quantity, 0);
  const way = receipt.method && paymentMethod(receipt.method);
  const { first, rest } = receipt;
  const delivery = orderMethod(order.shipping);
  const to = order.shipping?.address;
  const seller = shop.business;
  const site = new URL(shop.url).host;

  // Browsers name the saved file after the page's title.
  useEffect(() => {
    const before = document.title;
    const name = () => (document.title = `${shop.name} - ${title} ${number}`);
    const restore = () => (document.title = before);
    window.addEventListener('beforeprint', name);
    window.addEventListener('afterprint', restore);
    return () => {
      window.removeEventListener('beforeprint', name);
      window.removeEventListener('afterprint', restore);
    };
  }, [title, number]);

  const details: [string, string][] = [
    [t('receipt.order'), number],
    [t('receipt.ordered'), date(order.createdAt)],
    ...(receipt.paidAt ? [[t('receipt.paidOn'), date(receipt.paidAt)] as [string, string]] : []),
    ...(way ? [[t('receipt.method'), first && first.method !== receipt.method ? t('receipt.twoWays', { first: l(paymentMethod(first.method)?.label), rest: l(way.label) }) : l(way.label)] as [string, string]] : []),
  ];
  const totals: [string, string][] = [
    [t('order.subtotalItems', { count }), cents(itemsCents)],
    ...promoLine(order, t, cents),
    ...(order.shippingCents === undefined
      ? []
      : [[delivery ? l(delivery) : t('checkout.shippingCost'), order.shippingCents === 0 ? t('checkout.free') : cents(order.shippingCents)] as [string, string]]),
  ];

  return (
    <article class="receipt hidden text-[9.5pt] leading-[14pt] text-on-surface print:block" aria-label={title}>
      <header class="flex items-center justify-between gap-[10mm] border-b border-brand pb-[7mm]">
        <span class="flex items-center gap-[3.5mm]">
          <span dangerouslySetInnerHTML={{ __html: emblem }} />
          <span class="font-display text-[17pt] leading-none tracking-[0.22em] text-brand">{shop.wordmark ?? shop.name}</span>
        </span>
        <h1 class="font-display text-[25pt] leading-none">{title}</h1>
      </header>

      <div class={`${COLUMNS} py-[8mm] wrap-anywhere`}>
        <section>
          <h2 class={LABEL}>{t('receipt.seller')}</h2>
          <p class="font-medium">{seller?.name ?? shop.name}</p>
          {[...(seller?.address ?? []), seller?.phone, seller?.email, site].filter(Boolean).map((line) => (
            <p key={line}>{line}</p>
          ))}
          {seller?.ids?.map((id) => (
            <p key={id.value}>
              {l(id.label)} {id.value}
            </p>
          ))}
        </section>
        {to && (
          <section>
            <h2 class={LABEL}>{t('receipt.customer')}</h2>
            <p class="font-medium">{to.name}</p>
            {[...addressText(to, i18n), ...(to.phone ? [to.phone] : [])].map((line) => (
              <p key={line}>{line}</p>
            ))}
          </section>
        )}
        <section class="col-start-3">
          <h2 class={LABEL}>{t('order.label')}</h2>
          <dl>
            {details.map(([label, value]) => (
              <div key={label} class={ROW}>
                <dt class="whitespace-nowrap">{label}</dt>
                <dd class="pl-[5mm] text-right font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <table class="w-full border-collapse">
        <thead>
          <tr class={`border-y border-outline-variant ${LABEL}`}>
            <th scope="col" class="py-[2mm] text-left font-normal">{t('receipt.item')}</th>
            <th scope="col" class={`w-[24mm] py-[2mm] font-normal ${NUMBER}`}>{t('receipt.quantity')}</th>
            <th scope="col" class={`w-[33mm] py-[2mm] font-normal ${NUMBER}`}>{t('receipt.unit')}</th>
            <th scope="col" class={`w-[33mm] py-[2mm] font-normal ${NUMBER}`}>{t('receipt.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((item) => {
            const f = facts[item.productId];
            const color = f?.colors[item.color];
            return (
              <tr key={`${item.productId}|${item.color}|${item.size}`} class="break-inside-avoid border-b border-outline-variant/60 align-top">
                <td class="py-[2.5mm]">
                  <span class="block font-medium">{l(item.name)}</span>
                  <span class="block text-[8.5pt] leading-[12pt] text-on-surface-variant">{[f?.brand, color && l(color), sizeLabel(item.size)].filter(Boolean).join(' · ')}</span>
                </td>
                <td class={`py-[2.5mm] ${NUMBER}`}>{item.quantity}</td>
                <td class={`py-[2.5mm] ${NUMBER}`}>{cents(item.unitPriceCents)}</td>
                <td class={`py-[2.5mm] ${NUMBER}`}>{cents(item.unitPriceCents * item.quantity)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div class={`${COLUMNS} break-inside-avoid pt-[4mm]`}>
        <div class="col-start-3">
          <dl class="flex flex-col gap-[1.5mm]">
            {totals.map(([label, value]) => (
              <div key={label} class={ROW}>
                <dt>{label}</dt>
                <dd class={NUMBER}>{value}</dd>
              </div>
            ))}
            <div class={`${ROW} mt-[1.5mm] border-t border-on-surface pt-[2.5mm] font-display text-[15pt] leading-[18pt]`}>
              <dt>{t('checkout.total')}</dt>
              <dd class={NUMBER}>{cents(order.totalCents)}</dd>
            </div>
            {first && (
              <div class={ROW}>
                <dt>{t('receipt.first', { date: date(first.at!) })}</dt>
                <dd class={NUMBER}>{sum(first)}</dd>
              </div>
            )}
            {rest && (
              <div class={ROW}>
                <dt>{t('receipt.rest')}</dt>
                <dd class={NUMBER}>{sum(rest)}</dd>
              </div>
            )}
            {state !== 'cancelled' && (
              <div class={`${ROW} font-medium`}>
                <dt>{t(`receipt.state.${state}`)}</dt>
                <dd class={NUMBER}>{sum(receipt.sum)}</dd>
              </div>
            )}
            {receipt.refunds?.map((back) => (
              <div key={back.at} class={ROW}>
                <dt>{t('receipt.refunded', { date: date(back.at) })}</dt>
                <dd class={NUMBER}>-{sum(back)}</dd>
              </div>
            ))}
          </dl>
          {receipt.reference && (
            <p class="pt-[2mm] text-[8pt] leading-[11pt] break-all text-on-surface-variant">
              {t('receipt.reference')} <span class="inline-block">{receipt.reference}</span>
            </p>
          )}
        </div>
      </div>

      {state !== 'paid' && <p class="break-inside-avoid pt-[8mm] font-medium">{t(`receipt.note.${state}`)}</p>}

      <footer class="receipt-foot flex items-center justify-between gap-[6mm] border-t border-outline-variant pt-[2.5mm] text-[8pt] leading-[11pt] text-on-surface-variant">
        <span>{t('receipt.questions', { number })}</span>
        <span class="whitespace-nowrap">{seller?.email ?? site}</span>
      </footer>
    </article>
  );
}
