// Returns on an order's page: until when one can be asked for, and where each
// one is, with what the shop had to say. One the shop does not have yet can be
// called off here.
import { useEffect, useState } from 'preact/hooks';
import { AccountError, type AccountBackend, type Order } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import type { ReorderFacts } from '@/lib/reorder';
import { refundBy, returnable, returnStep, returnSteps, returnWindow, type OrderReturn } from '@/lib/returns';
import { haptic } from './fields';
import type { StatusIcons } from './orders-ui';
import { SvgIcon } from './SvgIcon';
import { Button, IconCircle, Notice, Reveal } from './ui';

interface Props {
  order: Order;
  api: AccountBackend;
  i18n: I18n;
  icons: StatusIcons;
  facts: Record<string, ReorderFacts>;
  onOrder: (order: Order) => void;
}

function OneReturn({ ret, order, api, i18n, icons, facts, onOrder }: Props & { ret: OrderReturn }) {
  const { t, l, cents, intl, sizeLabel, date } = i18n;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const step = returnStep(ret.status);
  if (!step) return null;
  const said = ret.history.at(-1)?.note;
  const due = step.next.length ? refundBy(order, ret) : undefined;
  const line = (i: OrderReturn['items'][number]) => {
    const f = facts[i.productId];
    const name = order.items.find((x) => x.productId === i.productId)?.name;
    const variant = (color: string, size: string) => [f?.colors[color] ? l(f.colors[color]) : '', sizeLabel(size)].filter(Boolean).join(', ');
    const old = `${i.quantity > 1 ? `${i.quantity} × ` : ''}${name ? l(name) : i.productId} (${variant(i.color, i.size)})`;
    return i.to ? t('return.instead', { old, new: variant(i.to.color, i.to.size) }) : old;
  };
  // The way a return like this one goes, from asked for to done.
  const way = returnSteps.filter((s) => s.step >= 0 && s.id !== (ret.outcome === 'refund' ? 'EXCHANGED' : 'REFUNDED'));

  const callOff = async () => {
    setBusy(true);
    setError('');
    try {
      onOrder(await api.cancelReturn(order.orderId, ret.id));
      haptic([10, 40, 10]);
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      haptic([30, 40, 30]);
    }
    setBusy(false);
    setAsking(false);
  };

  return (
    <li class="flex flex-col gap-3 rounded-2xl bg-surface-container-low p-4">
      <div class="flex items-start gap-3">
        <IconCircle body={icons[step.icon]} tone={step.next.length ? 'inverse' : 'sand'} />
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex flex-wrap items-baseline justify-between gap-x-3">
            <span class="text-title-m font-medium">{l(step.label)}</span>
            {ret.refund && step.step >= 0 && <span class="font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{cents(ret.refund.cents)}</span>}
          </span>
          <span class="text-body-m text-on-surface-variant">{ret.items.map(line).join(' · ')}</span>
        </div>
      </div>
      {step.step >= 0 && (
        <ol class="grid grid-cols-4 gap-1.5" aria-label={t('return.progress')}>
          {way.map((s, i) => (
            <li key={s.id} class="h-1 overflow-hidden rounded-full bg-outline-variant/60" aria-current={s.id === ret.status ? 'step' : undefined} data-tooltip={l(s.label)}>
              <span class="sr-only">{l(s.label)}</span>
              {s.step <= step.step && <span class="lux-step block h-full rounded-full bg-on-surface" style={{ animationDelay: `${200 + i * 110}ms` }} />}
            </li>
          ))}
        </ol>
      )}
      <div class="flex flex-col gap-1 text-body-m">
        <p>
          {l(step.note)} {said && <span class="font-medium whitespace-pre-line">{said}</span>}
        </p>
        {step.id === 'ACCEPTED' && <p class="text-on-surface-variant">{t(`return.sendBack.${ret.sendBack}`)}</p>}
        {due && <p class="font-medium">{t('return.payBy', { date: new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'long' }).format(due) })}</p>}
        <p class="text-label-m text-on-surface-variant">{date(ret.history.at(-1)!.at, true)}</p>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {step.next.includes('CANCELLED') && (
        <div>
          <Reveal open={!asking}>
            <button type="button" data-ripple onClick={() => setAsking(true)} class="state-layer press-morph -ml-3 inline-flex h-10 items-center rounded-full px-3 text-label-l font-medium underline underline-offset-4">
              {t('return.callOff')}
            </button>
          </Reveal>
          <Reveal open={asking}>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="text-body-m font-medium">{t('return.callOffSure')}</p>
              <span class="flex flex-wrap gap-2">
                <Button type="button" variant="text" onClick={() => setAsking(false)}>
                  {t('return.keep')}
                </Button>
                <Button type="button" variant="inverse" busy={busy} onClick={callOff}>
                  {t('return.callOff')}
                </Button>
              </span>
            </div>
          </Reveal>
        </div>
      )}
    </li>
  );
}

export function ReturnsCard(props: Props) {
  const { order, i18n } = props;
  const { t, href, intl } = i18n;
  const span = returnWindow(order);
  const returns = [...(order.returns ?? [])].reverse();

  // Sent here right after asking for one: the page was not built yet when the browser looked for it.
  useEffect(() => {
    if (location.hash === '#returns') document.getElementById('returns')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  if (span.state === 'early') return null;
  const can = span.state === 'open' && returnable(order).some((p) => p.left > 0);
  const until = new Intl.DateTimeFormat(intl, { weekday: 'long', day: 'numeric', month: 'long' }).format(span.until);
  return (
    <section id="returns" aria-labelledby="returns-title" class="flex scroll-mt-24 animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 [animation-delay:160ms] sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
            <SvgIcon name="replay-rounded" class="size-5" />
          </span>
          <div class="flex min-w-0 flex-col gap-0.5">
            <h2 id="returns-title" class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">
              {t('return.card.title')}
            </h2>
            {(can || !returns.length) && <p class="text-body-l">{t(can ? 'return.card.open' : 'return.card.closed', { date: until })}</p>}
          </div>
        </div>
        {can && (
          <a href={href(`/account/return/?id=${encodeURIComponent(order.orderId)}`)} data-ripple class="state-layer press-morph inline-flex h-10 shrink-0 items-center rounded-full border border-outline-variant px-4 text-label-l font-medium">
            {t(returns.length ? 'return.card.more' : 'return.card.start')}
          </a>
        )}
      </div>
      {returns.length > 0 && (
        <ul class="flex flex-col gap-2.5">
          {returns.map((ret) => (
            <OneReturn key={ret.id} {...props} ret={ret} />
          ))}
        </ul>
      )}
    </section>
  );
}
