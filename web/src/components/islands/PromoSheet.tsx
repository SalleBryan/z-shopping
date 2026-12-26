// One promo code: its ticket, what it did, sharing it, and changing, stopping
// or deleting it.
import { useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { dayText, givesText, overBecause, promoLink, promoState, type PromoAction, type ShopPromo } from '@/lib/promos';
import { shop } from '@/lib/shop';
import { whatsApp } from '@/lib/whatsapp';
import { Figure, inShop, Ticket, Uses } from './promo-ui';
import { Sheet } from './sheet';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, Notice, ToolButton, useCountUp } from './ui';

const PART = 'flex flex-col gap-3 rounded-[1.25rem] bg-surface p-4';

function Figures({ promo, i18n }: { promo: ShopPromo; i18n: I18n }) {
  const { t, intl } = i18n;
  const cost = inShop(i18n);
  const [used, off, sold] = [useCountUp(promo.used), useCountUp(promo.off), useCountUp(promo.sold)];
  return (
    <div class="grid grid-cols-2 gap-2.5 *:last:col-span-2 sm:grid-cols-3 sm:*:last:col-span-1">
      <Figure label={t('promos.orders')} value={new Intl.NumberFormat(intl).format(used)} tip={t('promos.ordersTip')} />
      <Figure label={t('promos.given')} value={cost(off)} tip={t('promos.givenTip')} />
      <Figure label={t('promos.sold')} value={cost(sold)} tip={t('promos.soldTip')} />
    </div>
  );
}

export function PromoSheet({ promo, today, warning, i18n, act, onEdit, onClose }: {
  promo: ShopPromo;
  today: string;
  /** Something changed under what was being done. */
  warning?: string;
  i18n: I18n;
  act: (action: PromoAction) => Promise<void>;
  onEdit: () => void;
  onClose: () => void;
}) {
  const { t, intl, locale, date } = i18n;
  const cost = inShop(i18n);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(warning ?? '');
  const state = promoState(promo, today);
  const why = overBecause(promo, today);
  const link = promoLink(location.origin, locale, promo.code);
  const message = t(promo.ends ? 'promos.messageUntil' : 'promos.message', { what: givesText(promo, i18n, cost), shop: shop.name, code: promo.code, link, date: promo.ends ? dayText(intl, promo.ends) : '' });
  const run = async (action: PromoAction, after?: () => void) => {
    setBusy(true);
    setError('');
    try {
      await act(action);
      after?.();
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
    }
    setBusy(false);
  };
  return (
    <Sheet
      titleId="promo-title"
      i18n={i18n}
      onClose={onClose}
      head={
        <h2 id="promo-title" class="min-w-0 font-display text-headline-s leading-tight tracking-[0.06em] wrap-anywhere">
          {promo.code}
        </h2>
      }
      foot={(close) =>
        why === 'stopped' ? (
          <div class="flex flex-wrap gap-2.5">
            <Button type="button" variant="inverse" class="flex-1 rounded-full whitespace-nowrap" busy={busy} onClick={() => void run({ do: 'start', code: promo.code })}>
              {t('promos.start')}
            </Button>
            <Button type="button" variant="tonal" class="grow rounded-full" onClick={() => close(onEdit)}>
              {t('promos.edit')}
            </Button>
          </div>
        ) : (
          <Button type="button" variant={why ? 'inverse' : 'tonal'} class="w-full rounded-full" onClick={() => close(onEdit)}>
            <SvgIcon name={why ? 'autorenew-rounded' : 'edit-outline-rounded'} class="size-5" />
            {t(why ? 'promos.again' : 'promos.edit')}
          </Button>
        )
      }
    >
      {(close) => (
        <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-1 pb-5 md:px-6">
          {error && <Notice tone="error">{error}</Notice>}
          <Ticket promo={promo} today={today} i18n={i18n} fresh>
            <Uses promo={promo} i18n={i18n} />
          </Ticket>
          {promo.used > 0 ? (
            <Figures promo={promo} i18n={i18n} />
          ) : (
            <div class="flex items-start gap-3 rounded-[1.25rem] bg-surface-container p-4">
              <SvgIcon name="receipt-long-outline-rounded" class="mt-0.5 size-5 shrink-0 text-brand" />
              <span class="flex min-w-0 flex-col gap-0.5">
                <span class="text-title-s font-medium">{t('promos.none.title')}</span>
                <span class="text-body-m text-on-surface-variant">{t(state === 'over' ? 'promos.none.over' : 'promos.none.text')}</span>
              </span>
            </div>
          )}
          {state !== 'over' && (
            <section class={PART}>
              <h3 class={LABEL}>{t('promos.share')}</h3>
              <p class="text-body-m text-on-surface-variant">{state === 'soon' ? t('promos.share.soon', { date: dayText(intl, promo.starts!) }) : t('promos.share.text')}</p>
              <span class="flex items-center gap-2">
                <a href={whatsApp(message)} target="_blank" rel="noopener noreferrer" data-ripple class="state-layer press-morph inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-tertiary px-4 text-label-l font-medium text-on-tertiary">
                  <SvgIcon name="whatsapp" class="size-5 shrink-0" />
                  WhatsApp
                </a>
                <ToolButton icon="link-rounded" label={t('admin.copyLink')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(link)} />
                <ToolButton icon="content-copy-outline-rounded" label={t('promos.copyCode')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(promo.code)} />
              </span>
            </section>
          )}
          <section class={PART}>
            <h3 class={LABEL}>{t('promos.history')}</h3>
            <ul class="flex flex-col gap-2">
              {promo.changes.map((c) => (
                <li key={c.at} class="flex flex-wrap items-baseline justify-between gap-x-3 text-body-m">
                  <span>{t(`promos.did.${c.what}`, { by: c.by })}</span>
                  <span class="text-on-surface-variant">{date(c.at, true)}</span>
                </li>
              ))}
            </ul>
          </section>
          {state !== 'over' && <AskFirst label={t('promos.stop')} question={t('promos.stopSure', { code: promo.code })} keep={t('promos.keep')} yes={t('promos.stopYes')} busy={busy} onYes={() => void run({ do: 'stop', code: promo.code })} />}
          {promo.used === 0 && promo.sold === 0 && (
            <AskFirst label={t('promos.delete')} question={t('promos.deleteSure', { code: promo.code })} keep={t('promos.keep')} yes={t('promos.deleteYes')} busy={busy} onYes={() => void run({ do: 'delete', code: promo.code }, () => close())} />
          )}
        </div>
      )}
    </Sheet>
  );
}
