// Asking to send pieces of an order back, in three short steps: which ones and
// why, the money or an exchange, then a check before it is sent. What the
// request comes to is beside the steps on wide screens. The rules are in
// src/lib/returns.ts; the order API checks them again.
import { useEffect, useState } from 'preact/hooks';
import { accountBackend, AccountError, type AccountBackend, type Order, type OrderLine } from '@/lib/account';
import { createI18n } from '@/lib/i18n';
import { icons } from '@/lib/icons';
import { variantStock } from '@/lib/inventory';
import type { ReorderFacts } from '@/lib/reorder';
import { NOTE_LENGTH, oursToPay, reasonById, refundOf, returnable, returnReasons, returnWindow, ownTerms, type Outcome, type ReturnItem } from '@/lib/returns';
import { guestKey } from '@/stores/guest-orders';
import { orderNumber } from './orders-ui';
import { Reveal, haptic } from './fields';
import { SelectField } from './picker';
import { SvgIcon } from './SvgIcon';
import { useStock } from './use-stock';
import { Button, Chip, ChoiceCard, EmptyPage, EmptyPageLink, Field, LocalPreviewNotice, Notice, QuantityStepper, Spinner, StepBack, StepNext, Steps } from './ui';

const STEPS = ['pieces', 'choice', 'review'] as const;
type Step = (typeof STEPS)[number];
type Facts = Record<string, ReorderFacts>;
/** A piece picked to go back, while the reason and what to have instead are still being chosen. */
interface Picked {
  quantity: number;
  reason: string;
  color: string;
  size: string;
}

const keyOf = (line: OrderLine) => `${line.productId}|${line.color}|${line.size}`;
const TILE = 'flex flex-col gap-1 rounded-2xl bg-surface-container-low p-4';
const TILE_LABEL = 'text-label-m tracking-[0.18em] text-on-surface-variant uppercase';

export default function ReturnFlow({ locale, facts, localCode }: { locale: string; facts: Facts; localCode: string }) {
  const i18n = createI18n(locale);
  const { t, l, href, cents, charged, intl, money, sizeLabel } = i18n;
  const [api, setApi] = useState<AccountBackend>();
  const [order, setOrder] = useState<Order | null>();
  const [unavailable, setUnavailable] = useState(false);
  const [missing, setMissing] = useState('');
  const [step, setStep] = useState<Step>('pieces');
  const [picked, setPicked] = useState<Record<string, Picked>>({});
  const [wanted, setWanted] = useState<Outcome>();
  const [note, setNote] = useState('');
  /** Shows what is missing, and shakes it each time it is asked for again. */
  const [shake, setShake] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const ids = [...new Set((order?.items ?? []).map((item) => item.productId))];
  const [stock, putStock] = useStock(Object.fromEntries(Object.entries(facts).map(([id, f]) => [id, f.availability ?? {}])), ids);

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('id') ?? '';
    accountBackend().then(async (b) => {
      if (!b) return setUnavailable(true);
      setApi(b);
      if (!guestKey(id) && !(await b.current())) return location.replace(href(`/account/sign-in/?next=${encodeURIComponent(location.pathname + location.search)}`));
      try {
        const kept = id ? await b.getOrder(id) : null;
        // Found by its number and phone alone: the link kept for it is what sends something back.
        const found = kept?.guest?.found ? null : kept;
        if (!found) setMissing(t(kept ? 'order.found' : 'order.error.not-found'));
        else {
          // With a single thing to send back, there is nothing to pick.
          const left = returnable(found).filter((x) => x.left > 0);
          if (left.length === 1) setPicked({ [keyOf(left[0]!.line)]: { quantity: left[0]!.left === 1 ? 1 : left[0]!.left, reason: '', color: '', size: '' } });
        }
        setOrder(found);
      } catch (e) {
        setMissing(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
        setOrder(null);
      }
    });
  }, []);

  // Each step starts at its top, when that has been scrolled past.
  useEffect(() => {
    const top = document.getElementById('return-steps');
    if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [step]);

  if (unavailable) return <Notice>{t('auth.unavailable')}</Notice>;
  if (order === undefined) return <Spinner label={t('common.loading')} />;
  if (!order)
    return (
      <EmptyPage icon="search-off-rounded" title={t('order.missing.title')} text={missing}>
        <EmptyPageLink main href={href('/account/')}>
          {t('order.back')}
        </EmptyPageLink>
      </EmptyPage>
    );

  const orderPage = href(`/account/order/?id=${encodeURIComponent(order.orderId)}`);
  const long = new Intl.DateTimeFormat(intl, { weekday: 'long', day: 'numeric', month: 'long' });
  const short = new Intl.DateTimeFormat(intl, { day: 'numeric', month: 'long' });
  const span = returnWindow(order);
  const pieces = returnable(order);
  const blocked =
    order.status === 'CANCELLED'
      ? { icon: 'block-rounded' as const, title: t('return.cancelled.title'), text: t('return.cancelled.text') }
    : span.state === 'early'
      ? { icon: 'local-shipping-outline-rounded' as const, title: t('return.early.title'), text: t('return.early.text') }
      : pieces.every((p) => p.left <= 0) && !done
        ? { icon: 'check-circle-rounded' as const, title: t('return.none.title'), text: t('return.none.text') }
        : span.state === 'closed'
          ? { icon: 'schedule-outline-rounded' as const, title: t('return.closed.title'), text: t('return.closed.text', { date: long.format(span.until) }) }
          : undefined;
  if (blocked || span.state === 'early')
    return (
      <EmptyPage icon={blocked!.icon} title={blocked!.title} text={blocked!.text}>
        <EmptyPageLink main href={orderPage}>
          {t('return.toOrder')}
        </EmptyPageLink>
        <EmptyPageLink href={href('/')}>{t('common.keepShopping')}</EmptyPageLink>
      </EmptyPage>
    );

  const chosen = pieces.flatMap(({ line, left }) => (picked[keyOf(line)] && left > 0 ? [{ line, left, ...picked[keyOf(line)]! }] : []));
  const photo = (line: OrderLine) => {
    const f = facts[line.productId];
    return f && (f.colorImages[line.color] ?? f.image);
  };
  /** Just the size where the word is already above it. */
  const bareSize = (size: string) => (sizeLabel(size) === t('cart.size', { size }) ? size : sizeLabel(size));
  const variant = (productId: string, color: string, size: string) => {
    const label = facts[productId]?.colors[color];
    return [label ? l(label) : '', sizeLabel(size)].filter(Boolean).join(' · ');
  };
  const patch = (line: OrderLine, change: Partial<Picked>) => (setPicked((p) => ({ ...p, [keyOf(line)]: { ...p[keyOf(line)]!, ...change } })), setError(''));

  /** Whether a size and colour can be had instead: another one, or the same when the shop is at fault. */
  const canHave = (x: (typeof chosen)[number], color: string, size: string) => {
    const f = facts[x.line.productId];
    if (!f?.colors[color] || !f.sizes.includes(size)) return false;
    if (color === x.line.color && size === x.line.size && !reasonById(x.reason)?.ours) return false;
    return (variantStock(stock[x.line.productId], color, size).left ?? Infinity) >= x.quantity;
  };
  const colorsFor = (x: (typeof chosen)[number]) => {
    const f = facts[x.line.productId];
    return f ? Object.keys(f.colors).filter((c) => f.sizes.some((s) => canHave(x, c, s))) : [];
  };
  const { outcomes } = ownTerms(order);
  const swappable = outcomes.includes('exchange') && chosen.every((x) => colorsFor(x).length > 0);
  const first = wanted ?? outcomes[0]!;
  const outcome: Outcome = first === 'exchange' && !swappable ? 'refund' : first;
  // The colour they have is where most start; the size is theirs to say.
  const instead = (x: (typeof chosen)[number]) => {
    const colors = colorsFor(x);
    const color = colors.includes(x.color) ? x.color : colors.includes(x.line.color) ? x.line.color : (colors[0] ?? '');
    const sizes = facts[x.line.productId]?.sizes ?? [];
    const only = sizes.length === 1 && canHave(x, color, sizes[0]!) ? sizes[0]! : '';
    return { color, size: canHave(x, color, x.size) ? x.size : only };
  };
  const items: ReturnItem[] = chosen.map((x) => ({
    productId: x.line.productId,
    size: x.line.size,
    color: x.line.color,
    quantity: x.quantity,
    reason: x.reason,
    ...(outcome === 'exchange' ? { to: instead(x) } : {}),
  }));
  const refund = refundOf(order, items);
  const exact = refund.currency !== i18n.currency ? money(refund.amount, refund.currency) : undefined;
  const faulty = oursToPay(items);
  const weSend = faulty || span.terms.sendBack === 'shop';
  const { days, working } = span.terms.refund;
  const period = t(`return.period.${working ? 'working' : 'days'}`, { count: days });
  const count = chosen.reduce((n, x) => n + x.quantity, 0);
  const way = order.payment?.method;

  const fail = () => {
    setShake((n) => n + 1);
    haptic([30, 40, 30]);
  };
  const wrong: Record<Step, string | false> = {
    pieces: !chosen.length ? t('return.need.pieces') : chosen.some((x) => !x.reason) && t('return.need.reason'),
    choice: outcome === 'exchange' && items.some((i) => !i.to?.size) && t('return.need.instead'),
    review: false,
  };
  const go = (next: Step) => {
    const stop = STEPS.slice(0, STEPS.indexOf(next)).find((s) => wrong[s]);
    setStep(stop ?? next);
    setError('');
    if (stop) return fail();
    setShake(0);
    haptic(8);
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    if (step !== 'review') return go(STEPS[STEPS.indexOf(step) + 1]!);
    if (!api || busy || done) return;
    setBusy(true);
    setError('');
    try {
      await api.askReturn(order.orderId, { outcome, items, ...(faulty && note.trim() ? { note: note.trim() } : {}) });
      setDone(true);
      haptic([10, 40, 10]);
      // Let the tick land before the order page opens.
      window.setTimeout(() => location.assign(`${orderPage}#returns`), 700);
    } catch (err) {
      if (err instanceof AccountError && err.stock) putStock(err.stock);
      setError(t(err instanceof AccountError ? err.key : 'auth.error.generic'));
      fail();
    }
    setBusy(false);
  };

  const thumb = (line: OrderLine, size: string) => (photo(line) ? <img src={photo(line)} alt="" width={64} height={64} class={`${size} shrink-0 rounded-xl object-cover`} /> : <span class={`${size} shrink-0 rounded-xl bg-surface-container`} />);

  return (
    <form onSubmit={submit} noValidate class="grid grid-cols-[minmax(0,1fr)] items-start gap-5 pt-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-8">
      <header class="flex flex-wrap items-end justify-between gap-3 px-1 lg:col-span-2">
        <h1 class="animate-rise-in font-display text-display-s leading-none">{t('return.title')}</h1>
        <span class="inline-flex items-center gap-1.5 text-label-m tracking-[0.16em] text-on-surface-variant uppercase">
          <SvgIcon name="event-outline-rounded" class="size-4" />
          {t('return.until', { date: short.format(span.until) })}
        </span>
      </header>

      <div id="return-steps" class="flex min-w-0 scroll-mt-24 flex-col gap-5">
        <Steps steps={STEPS.map((id) => ({ id, label: t(`return.step.${id}`) }))} at={step} label={t('return.steps')} onGo={go} />
        <LocalPreviewNotice i18n={i18n} code={localCode} />

        <section key={step} class="flex animate-rise-in flex-col gap-5 rounded-[1.75rem] border border-outline-variant/60 p-4 sm:p-7">
          {step === 'pieces' && (
            <>
              <div class="flex flex-col gap-1 max-sm:px-1">
                <h2 class="font-display text-headline-s">{t('return.pieces.title')}</h2>
                <p class="text-body-m text-on-surface-variant">
                  <a href={orderPage} class="underline decoration-outline-variant underline-offset-4 hover:decoration-current">
                    {t('order.title', { id: orderNumber(order.orderId) })}
                  </a>
                  {t('return.pieces.lead', { date: short.format(new Date(order.history!.findLast((h) => h.status === 'DELIVERED')!.at)) })}
                </p>
              </div>
              <ul class="flex flex-col gap-2.5">
                {pieces.map(({ line, left }) => {
                  const key = keyOf(line);
                  const mine = left > 0 ? picked[key] : undefined;
                  return (
                    <li key={key} class={`rounded-2xl border transition-[border-color,background-color] duration-(--duration-effects) ${mine ? 'border-on-surface bg-surface-container-low' : 'border-outline-variant'} ${left > 0 ? '' : 'opacity-60'}`}>
                      <label class={`state-layer flex items-center gap-3.5 rounded-2xl p-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-secondary ${left > 0 ? 'cursor-pointer' : 'cursor-default'}`}>
                        <input
                          type="checkbox"
                          class="sr-only"
                          checked={!!mine}
                          disabled={left <= 0}
                          onChange={() => {
                            haptic(6);
                            setError('');
                            setShake(0);
                            setPicked(({ [key]: was, ...others }) => (was ? others : { ...others, [key]: { quantity: left, reason: '', color: '', size: '' } }));
                          }}
                        />
                        {thumb(line, 'size-16')}
                        <span class="flex min-w-0 flex-1 flex-col">
                          <span class="font-display text-title-l leading-tight">{l(line.name)}</span>
                          <span class="text-body-m text-on-surface-variant">{[variant(line.productId, line.color, line.size), left > 1 ? t('order.qty', { count: left }) : ''].filter(Boolean).join(' · ')}</span>
                          <span class="text-label-l tabular-nums">{left > 0 ? cents(line.unitPriceCents * left) : t('return.already')}</span>
                        </span>
                        <span aria-hidden="true" class={`grid size-6 shrink-0 place-items-center border-2 transition-[border-radius,background-color,border-color] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${mine ? 'rounded-full border-inverse-surface bg-inverse-surface text-inverse-on-surface' : 'rounded-[7px] border-outline'}`}>
                          {mine && <SvgIcon name="check-rounded" class="size-4 animate-pop-in" />}
                        </span>
                      </label>
                      <Reveal open={!!mine}>
                        <div class="flex flex-col gap-3 px-3 pt-2 pb-3 sm:flex-row sm:items-start">
                          <div class="min-w-0 flex-1">
                            <SelectField
                              i18n={i18n}
                              required
                              id={`reason-${key}`}
                              label={t('return.reason')}
                              value={mine?.reason ?? ''}
                              placeholder={t('return.reasonPick')}
                              options={returnReasons.map((r) => ({ value: r.id, label: l(r.label) }))}
                              onChange={(reason) => patch(line, { reason })}
                              error={shake > 0 && mine && !mine.reason ? t('return.need.reason') : undefined}
                              shake={mine && !mine.reason ? shake : 0}
                            />
                          </div>
                          {left > 1 && (
                            <div class="flex items-center justify-between gap-3 sm:h-14">
                              <span class="text-label-l">{t('return.quantity')}</span>
                              <QuantityStepper value={mine?.quantity ?? left} max={left} onChange={(quantity) => patch(line, { quantity })} label={t('return.quantity')} less={t('return.fewer')} more={t('return.more')} />
                            </div>
                          )}
                        </div>
                      </Reveal>
                    </li>
                  );
                })}
              </ul>
              <Reveal open={!!faulty} class="-mt-5">
                <div class="pt-6">
                  <Field id="return-note" label={t('return.note')} value={note} onInput={setNote} maxLength={NOTE_LENGTH} />
                </div>
              </Reveal>
              {shake > 0 && !chosen.length && (
                <Notice key={shake} tone="error">
                  {t('return.need.pieces')}
                </Notice>
              )}
              <div class="flex justify-end">
                <StepNext label={t('return.toChoice')} />
              </div>
            </>
          )}

          {step === 'choice' && (
            <>
              <h2 class="font-display text-headline-s max-sm:px-1">{t('return.choice.title')}</h2>
              <div class="flex flex-col gap-2.5" role="radiogroup" aria-label={t('return.choice.title')}>
                {outcomes.includes('refund') && (
                  <ChoiceCard
                    name="outcome"
                    value="refund"
                    checked={outcome === 'refund'}
                    onPick={() => (setWanted('refund'), setShake(0))}
                    icon={icons['payments-outline-rounded']}
                    title={t('return.refund')}
                    detail={way && t(`return.refundTo.${way}`)}
                    note={[refund.delivery > 0 && t('return.deliveryBack', { amount: cents(refund.delivery) }), chosen.some((x) => x.line.offCents) && t('return.lessPromo', { code: order.promo!.code })].filter(Boolean).join(' ') || undefined}
                    amount={cents(refund.cents)}
                  />
                )}
                {outcomes.includes('exchange') && (
                  <ChoiceCard
                    name="outcome"
                    value="exchange"
                    checked={outcome === 'exchange'}
                    onPick={() => (setWanted('exchange'), setShake(0))}
                    disabled={!swappable}
                    icon={icons['replay-rounded']}
                    title={t('return.exchange')}
                    detail={swappable ? t('return.setAside') : t('return.noExchange')}
                  />
                )}
              </div>
              <Reveal open={outcome === 'exchange'} class="-mt-5">
                <div class="flex flex-col gap-4 pt-5">
                  {chosen.map((x) => {
                    const f = facts[x.line.productId];
                    if (!f) return null;
                    const to = instead(x);
                    const key = keyOf(x.line);
                    const colors = Object.keys(f.colors);
                    return (
                      <div key={key} class="flex flex-col gap-4 rounded-2xl bg-surface-container-low p-4">
                        <div class="flex items-center gap-3">
                          {thumb(x.line, 'size-12')}
                          <span class="flex min-w-0 flex-col">
                            <span class="text-title-m font-medium">{l(x.line.name)}</span>
                            <span class="text-body-m text-on-surface-variant">
                              {t('return.insteadOf')} {variant(x.line.productId, x.line.color, x.line.size)}
                            </span>
                          </span>
                        </div>
                        {colors.length > 1 && (
                          <fieldset class="flex flex-wrap gap-2">
                            <legend class={`mb-2 ${TILE_LABEL}`}>{t('return.colour')}</legend>
                            {colors.map((c) => (
                              <Chip key={c} name={`color-${key}`} value={c} label={l(f.colors[c]!)} checked={to.color === c} out={!colorsFor(x).includes(c)} outLabel={t('product.sizeSoldOut', { size: l(f.colors[c]!) })} onPick={() => patch(x.line, { color: c, size: '' })} />
                            ))}
                          </fieldset>
                        )}
                        {f.sizes.length > 1 && (
                          <fieldset>
                            <legend class={`mb-2 ${TILE_LABEL}`}>{t('return.size')}</legend>
                            <div key={to.size ? 0 : shake} class={`flex flex-wrap gap-2 ${shake > 0 && !to.size ? 'animate-field-shake' : ''}`}>
                              {f.sizes.map((s) => (
                                <Chip key={s} name={`size-${key}`} value={s} label={bareSize(s)} checked={to.size === s} out={!canHave(x, to.color, s)} outLabel={t('product.sizeSoldOut', { size: sizeLabel(s) })} onPick={() => patch(x.line, { color: to.color, size: s })} />
                              ))}
                            </div>
                          </fieldset>
                        )}
                        {shake > 0 && !to.size && (
                          <p class="flex items-center gap-2 text-body-m text-error" role="alert">
                            <SvgIcon name="error-outline-rounded" class="size-5" />
                            {t('return.need.instead')}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Reveal>
              <div class="flex flex-wrap items-center justify-between gap-3">
                <StepBack label={t('common.back')} onClick={() => go('pieces')} />
                <StepNext label={t('return.toReview')} />
              </div>
            </>
          )}

          {step === 'review' && (
            <>
              <h2 class="font-display text-headline-s max-sm:px-1">{t('return.review.title')}</h2>
              <dl class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
                <div class={TILE}>
                  <dt class={TILE_LABEL}>{t('return.review.back')}</dt>
                  <dd class="flex flex-col gap-1 text-body-m">
                    {chosen.map((x) => (
                      <span key={keyOf(x.line)} class="flex flex-col">
                        <span class="font-medium">
                          {x.quantity > 1 && `${x.quantity} × `}
                          {l(x.line.name)}
                        </span>
                        <span class="text-on-surface-variant">{[variant(x.line.productId, x.line.color, x.line.size), l(reasonById(x.reason)?.label)].join(' · ')}</span>
                      </span>
                    ))}
                  </dd>
                </div>
                <div class={TILE}>
                  <dt class={TILE_LABEL}>{t('return.review.get')}</dt>
                  {outcome === 'refund' ? (
                    <dd class="flex flex-col">
                      <span class="font-display text-headline-s whitespace-nowrap lining-nums tabular-nums">{cents(refund.cents)}</span>
                      {exact && <span class="text-body-m text-on-surface-variant tabular-nums">{exact}</span>}
                      <span class="text-body-m text-on-surface-variant">{way && t(`return.refundTo.${way}`)}</span>
                    </dd>
                  ) : (
                    <dd class="flex flex-col gap-1 text-body-m">
                      {items.map((i, n) => (
                        <span key={n} class="flex flex-col">
                          <span class="font-medium">
                            {i.quantity > 1 && `${i.quantity} × `}
                            {l(chosen[n]!.line.name)}
                          </span>
                          <span class="text-on-surface-variant">{variant(i.productId, i.to!.color, i.to!.size)}</span>
                        </span>
                      ))}
                    </dd>
                  )}
                </div>
                <div class={`${TILE} sm:col-span-2`}>
                  <dt class={TILE_LABEL}>{t('return.review.way')}</dt>
                  <dd class="text-body-m">
                    <span class="font-medium">{t(`return.sendBack.${weSend ? 'shop' : 'customer'}`)}</span> {t('return.how')} {outcome === 'refund' && t('return.moneyWithin', { period })}
                  </dd>
                </div>
              </dl>
              {error && <Notice tone="error">{error}</Notice>}
              <div class="flex items-center justify-between gap-3 max-sm:flex-col-reverse max-sm:gap-1">
                <StepBack label={t('common.back')} onClick={() => go('choice')} />
                <Button type="submit" variant="inverse" busy={busy} done={done} class="h-14 min-w-56 rounded-full tracking-[0.16em] uppercase max-sm:w-full">
                  {t('return.send')}
                </Button>
              </div>
            </>
          )}
        </section>
      </div>

      {/* What it comes to so far, beside the steps; the last step says it all on phones. */}
      <aside aria-labelledby="return-summary" class="lux-stats flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.75rem] p-6 text-on-night [animation-delay:120ms] max-lg:hidden lg:sticky lg:top-24">
        <h2 id="return-summary" class="font-display text-headline-s">
          {t('return.summary')}
        </h2>
        {count === 0 ? (
          <div class="flex flex-col gap-1">
            <span class="text-title-m">{t('return.summaryEmpty')}</span>
            <span class="text-body-m text-on-night/75">{t('return.summaryEmptyNote')}</span>
          </div>
        ) : (
          <>
            <div class="flex items-center gap-3">
              <span class="flex -space-x-4" aria-hidden="true">
                {chosen.slice(0, 4).map((x) => photo(x.line) && <img key={keyOf(x.line)} src={photo(x.line)} alt="" width={48} height={48} class="size-12 animate-pop-in rounded-full object-cover ring-2 ring-(--panel-2)" />)}
              </span>
              <span class="text-label-m tracking-[0.16em] text-on-night/70 uppercase">{t('common.items', { count })}</span>
            </div>
            <div class="flex flex-col border-t border-white/15 pt-4" aria-live="polite">
              <span class="text-label-m tracking-[0.16em] text-on-night/65 uppercase">{t(outcome === 'refund' ? 'return.moneyBack' : 'return.exchangeShort')}</span>
              {outcome === 'refund' ? (
                <span key={refund.cents} class="animate-fade-in font-display text-headline-l whitespace-nowrap lining-nums tabular-nums">
                  {cents(refund.cents)}
                </span>
              ) : (
                <span class="text-body-l">{items.map((i) => (i.to?.size ? variant(i.productId, i.to.color, i.to.size) : '')).filter(Boolean).join(', ') || t('return.exchange')}</span>
              )}
              {outcome === 'refund' && refund.delivery > 0 && <span class="text-body-m text-on-night/75">{t('return.deliveryBack', { amount: cents(refund.delivery) })}</span>}
              {outcome === 'refund' && exact && charged(0) && <span class="text-body-m text-on-night/75 tabular-nums">{exact}</span>}
            </div>
            <p class="flex items-start gap-2 text-body-m text-on-night/80">
              <SvgIcon name="local-shipping-outline-rounded" class="mt-0.5 size-5 shrink-0" />
              {t(`return.sendBack.${weSend ? 'shop' : 'customer'}`)}
            </p>
          </>
        )}
      </aside>
    </form>
  );
}
