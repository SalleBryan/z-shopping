// The link that opens an order placed without an account, to keep or to send
// to oneself. Whoever has it sees the order, the courier's code included.
import type { Order } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { orderNumber } from '@/lib/site-data';
import { whatsApp } from '@/lib/whatsapp';
import { orderLink } from '@/stores/guest-orders';
import { SvgIcon } from './SvgIcon';
import { IconCircle, ToolButton } from './ui';

export function KeepLink({ order, i18n: { t, locale } }: { order: Order; i18n: I18n }) {
  const link = orderLink(order, location.origin, locale);
  const text = t('track.keep.message', { shop: shop.name, number: orderNumber(order.orderId), link });
  return (
    <section aria-labelledby="keep-title" class="flex animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 [animation-delay:120ms] sm:p-5">
      <div class="flex items-start gap-3">
        <IconCircle name="link-rounded" tone="sand" />
        <div class="flex min-w-0 flex-col gap-0.5">
          <h2 id="keep-title" class="text-title-m font-medium">
            {t('track.keep.title')}
          </h2>
          <p class="text-body-m text-on-surface-variant">{t('track.keep.text')}</p>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <a href={whatsApp(text)} target="_blank" rel="noopener noreferrer" data-ripple class="state-layer press-morph inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full border border-outline-variant px-4 text-label-l font-medium">
          <SvgIcon name="whatsapp" class="size-5 shrink-0" />
          {t('track.keep.send')}
        </a>
        <ToolButton icon="content-copy-outline-rounded" label={t('admin.copyLink')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(link)} />
      </div>
    </section>
  );
}
