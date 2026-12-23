// The code a customer tells the courier once they have checked the parcel, on
// their order's page while it is on its way. The page looks now and then, so
// it moves on by itself when the courier has typed the code.
import { useEffect } from 'preact/hooks';
import type { AccountBackend, Order } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { paymentMethod } from '@/lib/payments';
import { haptic } from './fields';

const LOOK_EVERY_MS = 15_000;

export function HandoverCode({ order, api, i18n: { t }, onOrder }: { order: Order; api: AccountBackend; i18n: I18n; onOrder: (order: Order) => void }) {
  const code = order.handover!.code!;
  const cash = !!order.payment && !paymentMethod(order.payment.method)?.online;

  useEffect(() => {
    let gone = false;
    const look = async () => {
      if (document.hidden) return;
      // Without a connection the code stays on screen, which is what matters.
      const now = await api.getOrder(order.orderId).catch(() => null);
      if (gone || !now || (now.status === order.status && now.handover?.code === code)) return;
      onOrder(now);
      if (now.status === 'DELIVERED') haptic([10, 40, 10]);
    };
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    document.addEventListener('visibilitychange', look);
    return () => ((gone = true), window.clearInterval(timer), document.removeEventListener('visibilitychange', look));
  }, [order.orderId, order.status, code]);

  return (
    <section aria-labelledby="handover-title" class="flex animate-rise-in flex-col gap-3 rounded-[1.5rem] bg-white/10 p-4 [animation-delay:160ms]">
      <h2 id="handover-title" class="text-label-m tracking-[0.2em] text-on-night/75 uppercase">
        {t('handover.title')}
      </h2>
      <p class="flex gap-2" role="img" aria-label={[...code].join(' ')}>
        {[...code].map((digit, i) => (
          <span key={i} class="grid h-14 max-w-16 flex-1 animate-pop-in place-items-center rounded-[16px] bg-(--chart-1) font-display text-headline-l leading-none text-night lining-nums tabular-nums" style={{ animationDelay: `${240 + i * 70}ms` }}>
            {digit}
          </span>
        ))}
      </p>
      <p class="max-w-prose text-body-m text-on-night/85">{t(cash ? 'handover.textCash' : 'handover.text')}</p>
    </section>
  );
}
