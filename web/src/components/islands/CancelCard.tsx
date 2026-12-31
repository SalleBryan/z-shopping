// Cancelling an order on its own page (lib/cancel.ts): at once while nobody
// paid for it or packed it, otherwise by asking the shop, which gives back
// what was paid. Once it left, it says so and what can be done instead.
import { useState } from 'preact/hooks';
import { AccountError, type AccountBackend, type Order } from '@/lib/account';
import { moneyIn } from '@/lib/admin';
import { cancelWay } from '@/lib/cancel';
import type { I18n } from '@/lib/i18n';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Notice } from './ui';

export function CancelCard({ order, api, i18n: { t, date, intl }, onOrder }: { order: Order; api: AccountBackend; i18n: I18n; onOrder: (order: Order) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const way = cancelWay(order);
  const paid = moneyIn(order);
  const unpaid = way === 'now' || way === 'wait';
  const closes = order.holdUntil && new Intl.DateTimeFormat(intl, { timeStyle: 'short' }).format(new Date(order.holdUntil));
  const left = order.status === 'SHIPPED';
  if (!way && !left && !error) return null;

  const send = async (cancel: boolean) => {
    setBusy(true);
    setError('');
    try {
      onOrder(await api.cancelOrder(order.orderId, cancel));
      haptic([10, 40, 10]);
      // This card moves up once it was asked for, and the way to pay goes: bring what came of it on screen.
      window.setTimeout(() => (document.getElementById('cancel-order') ?? document.getElementById('order-title'))?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
    } catch (e) {
      const key = e instanceof AccountError ? e.key : 'auth.error.generic';
      setError(t(key));
      haptic([30, 40, 30]);
      // It moved on meanwhile: show how it is now.
      if (key === 'order.cancel.error') await api.getOrder(order.orderId).then((o) => o && onOrder(o), () => undefined);
    }
    setBusy(false);
  };

  const row = (icon: Parameters<typeof SvgIcon>[0]['name'], title: string, text: string) => (
    <div class="flex items-start gap-3">
      <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
        <SvgIcon name={icon} class="size-5" />
      </span>
      <div class="flex min-w-0 flex-col gap-0.5">
        <h2 class="text-title-m font-medium">{title}</h2>
        <p class="text-body-m text-on-surface-variant">{text}</p>
      </div>
    </div>
  );
  return (
    <section id="cancel-order" class="flex animate-rise-in flex-col gap-3 rounded-[1.5rem] border border-outline-variant/60 p-4 sm:p-5" aria-live="polite">
      {left ? (
        row('local-shipping-outline-rounded', t(order.cancelAsked ? 'order.cancel.tooLate' : 'order.cancel.left'), t('order.cancel.leftText'))
      ) : order.guest?.found ? (
        row('lock-outline-rounded', t('order.cancel.title'), t('order.cancel.link'))
      ) : way && order.cancelAsked ? (
        <>
          {row('schedule-outline-rounded', t('order.cancel.asked', { date: date(order.cancelAsked, true) }), unpaid ? t(closes ? 'order.cancel.waits' : 'order.cancel.waitsSoon', { time: closes ?? '' }) : t(paid ? 'order.cancel.askedPaid' : 'order.cancel.askedText'))}
          <AskFirst label={t('order.cancel.keep')} question={t('order.cancel.keepSure')} keep={t('common.back')} yes={t('order.cancel.keep')} busy={busy} onYes={() => void send(false)} />
        </>
      ) : (
        way && (
          <>
            {row('undo-rounded', t('order.cancel.title'), t(way === 'now' ? 'order.cancel.nowText' : way === 'wait' ? 'order.cancel.waitText' : paid ? 'order.cancel.paidText' : 'order.cancel.packedText'))}
            <AskFirst
              label={t(unpaid ? 'order.cancel.now' : 'order.cancel.ask')}
              question={t(way === 'now' ? 'order.cancel.nowSure' : way === 'wait' ? 'order.cancel.waitSure' : 'order.cancel.askSure')}
              keep={t('order.cancel.keep')}
              yes={t(unpaid ? 'order.cancel.now' : 'order.cancel.ask')}
              busy={busy}
              onYes={() => void send(true)}
            />
          </>
        )
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
