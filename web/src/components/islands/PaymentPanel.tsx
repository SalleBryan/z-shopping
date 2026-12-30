// An order's payment on its page: the ways to pay while it is waiting, what
// happened when the shopper comes back from the provider's page, and how it
// was paid once it is. Only the order API knows whether a payment went
// through, so this asks it and never trusts the address it came back to.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError, type AccountBackend, type Order } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { pageCountry } from '@/lib/market';
import { guestPayments, paymentMethod, shopPayments, walletNames, waysToPay } from '@/lib/payments';
import { haptic } from './fields';
import { receiptOf } from '@/lib/receipt';
import { firstWay, PaymentOptions } from './PaymentOptions';
import { TwoParts } from './TwoParts';
import { Button, IconCircle, Notice, Spinner } from './ui';

const ASK_EVERY_MS = 3000;
const ASK_FOR_MS = 60_000;

export function PaymentPanel({ order, api, i18n, icons, returned, onOrder }: {
  order: Order;
  api: AccountBackend;
  i18n: I18n;
  icons: Record<string, string>;
  /** Just back from a payment page. */
  returned: boolean;
  onOrder: (order: Order) => void;
}) {
  const { t, l, money, intl, date } = i18n;
  const waiting = order.status === 'PENDING_PAYMENT';
  const attempts = order.payment?.attempts ?? [];
  const last = attempts.at(-1);
  const onItsWay = attempts.some((a) => a.state === 'processing');
  // Someone who closed the page and came back later may have paid in between.
  const [asking, setAsking] = useState(waiting && attempts.some((a) => a.state !== 'failed'));
  const [picked, setPicked] = useState(order.payment?.method);
  const [pickedFirst, setPickedFirst] = useState(order.payment?.first?.method);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);

  useEffect(() => {
    if (!asking) return;
    const until = Date.now() + ASK_FOR_MS;
    let timer: number | undefined;
    let gone = false;
    const ask = async () => {
      try {
        const now = await api.checkPayment(order.orderId);
        if (gone) return;
        onOrder(now);
        const undecided = now.status === 'PENDING_PAYMENT' && now.payment?.attempts?.some((a) => a.state === 'processing');
        if (undecided && Date.now() < until) return void (timer = window.setTimeout(ask, ASK_EVERY_MS));
        if (now.status !== 'PENDING_PAYMENT') haptic([10, 40, 10]);
      } catch (e) {
        if (!gone) setError(t(e instanceof AccountError ? e.key : 'payment.error.provider'));
      }
      if (!gone) setAsking(false);
    };
    ask();
    return () => ((gone = true), window.clearTimeout(timer));
  }, [asking]);

  // The time alone when it is today, which it nearly always is.
  const end = order.holdUntil ? new Date(order.holdUntil) : undefined;
  const held =
    end && end.getTime() > Date.now()
      ? new Intl.DateTimeFormat(intl, { timeStyle: 'short', ...(end.toDateString() === new Date().toDateString() ? {} : { dateStyle: 'medium' }) }).format(end)
      : undefined;

  const frame = 'flex animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 sm:p-5';
  const payment = order.payment;
  const method = payment && paymentMethod(payment.method);

  if (!waiting) {
    if (!payment || !method || order.status === 'CANCELLED') return null;
    const due = !method.online && order.status !== 'DELIVERED';
    const { first, sum, paidAt } = receiptOf(order);
    return (
      <section aria-labelledby="payment-title" class={frame}>
        <div class="flex items-center gap-3">
          <IconCircle body={icons[method.icon]} tone="sand" />
          <span class="flex min-w-0 flex-1 flex-col">
            <h2 id="payment-title" class="text-title-m font-medium">
              {t(due ? 'payment.due' : first ? 'receipt.state.paid' : 'payment.paid', { method: l(method.label) })}
            </h2>
            {due && <span class="text-body-m text-on-surface-variant">{t('payment.cash.ready')}</span>}
          </span>
          <span class="font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{money(String(sum.amount), sum.currency)}</span>
        </div>
        {first && (
          <TwoParts
            share={payment.first!.cents / order.totalCents}
            now={{ title: l(paymentMethod(first.method)?.label), detail: t('payment.first.paid', { date: date(first.at!) }), amount: money(String(first.amount), first.currency), done: true }}
            later={{ title: l(method.label), detail: due || !paidAt ? undefined : t('payment.first.paid', { date: date(paidAt) }), amount: money(payment.amount, payment.currency), done: !due }}
          />
        )}
      </section>
    );
  }

  const address = order.shipping?.address;
  const ways = address ? waysToPay({ payer: pageCountry(), receiver: address.country, area: order.shipping?.area, cents: order.totalCents, delivery: order.shippingCents }, order.guest ? (guestPayments() ?? []) : shopPayments) : [];
  if (!ways.length && !asking && !onItsWay) return null;
  const way = ways.find((w) => w.method === picked) ?? ways[0];
  const before = firstWay(way, pickedFirst);

  if ((asking && (returned || onItsWay)) || onItsWay)
    return (
      <section class={frame} aria-live="polite">
        {asking ? (
          <div class="flex items-center gap-4">
            <Spinner label={t('payment.checking')} />
            <span class="flex flex-col">
              <span class="text-title-m font-medium">{t('payment.checking')}</span>
              <span class="text-body-m text-on-surface-variant">{t('payment.checkingNote')}</span>
            </span>
          </div>
        ) : (
          <>
            <Notice>{t('payment.slow')}</Notice>
            <Button variant="tonal" onClick={() => setAsking(true)} class="w-fit rounded-full">
              {t('payment.checkAgain')}
            </Button>
          </>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </section>
    );

  // They cancelled it, and it only waits for the page they opened to close (lib/cancel.ts).
  if (order.cancelAsked) return null;

  const pay = async () => {
    if (!way || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const next = await api.startPayment(order.orderId, { method: way.method, country: pageCountry(), ...(before ? { first: { method: before.method, cents: way.first!.cents } } : {}) });
      if (next.url) return location.assign(next.url);
      onOrder(next.order);
      if (next.order.status !== 'PENDING_PAYMENT') haptic([10, 40, 10]);
      else setAsking(true);
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'payment.error.provider'));
      haptic([30, 40, 30]);
    }
    sending.current = false;
    setBusy(false);
  };
  /** What is paid now: all of it, or the part before it leaves. */
  const now = before ?? (way && paymentMethod(way.method)?.online ? way : undefined);
  const names = new Intl.ListFormat(intl, { type: 'disjunction' }).format(walletNames(last?.country ?? ''));
  return (
    <section aria-labelledby="payment-title" class={frame}>
      <div class="flex flex-col gap-1">
        <h2 id="payment-title" class="font-display text-headline-s">
          {t('payment.title')}
        </h2>
        <p class="text-body-m text-on-surface-variant">{held ? t('payment.held', { time: held }) : t('payment.lead')}</p>
      </div>
      {last?.state === 'failed' && <Notice tone="error">{t(`payment.reason.${last.reason ?? 'other'}${last.method === 'card' && ['balance', 'limit'].includes(last.reason ?? '') ? 'Card' : ''}`, { wallet: names })}</Notice>}
      {returned && last?.state === 'open' && !asking && !error && <Notice>{t('payment.left')}</Notice>}
      <PaymentOptions i18n={i18n} ways={ways} value={way?.method} onChange={setPicked} first={pickedFirst} onFirst={setPickedFirst} total={order.totalCents} icons={icons} />
      {error && <Notice tone="error">{error}</Notice>}
      {way && (
        <Button variant="inverse" busy={busy} onClick={pay} class="h-14 rounded-full tracking-[0.12em] uppercase">
          {now ? t('payment.pay', { amount: money(now.amount, now.currency) }) : t('payment.confirmCash')}
        </Button>
      )}
    </section>
  );
}
