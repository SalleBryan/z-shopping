// Checkout in three short steps, so no screen is crowded: where it goes
// (a saved address shows as a card), how it travels, then a review with the
// place-order button. The order summary sits beside the steps on wide screens
// and folds into a bar above them on phones.
import { useStore } from '@nanostores/preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { accountBackend, AccountError, type Account, type AccountBackend } from '@/lib/account';
import { cleanAddress, isComplete, type Address } from '@/lib/address';
import { draftFor, dropDraft, keepDraft, keptDraft, STEPS, type Step } from '@/lib/checkout-draft';
import { createI18n } from '@/lib/i18n';
import type { Availability } from '@/lib/inventory';
import { attemptFor, attemptOver } from '@/lib/connection';
import { coversCountry, deliveryCountries, deliveryOptions, namedCities } from '@/lib/delivery-areas';
import { pageCountry } from '@/lib/market';
import { channelById, messageChannels } from '@/lib/messages';
import { guestPayments, paymentMethod, shopPayments, waysToPay } from '@/lib/payments';
import { $cart, $cartCount, $cartSubtotal, clearCart, lineKey } from '@/stores/cart';
import { $online } from '@/stores/connection';
import { $closed } from '@/stores/offers';
import { $promo, heedRefusal, promoOn } from '@/stores/promo';
import { promoProblem } from '@/lib/promos';
import { AddressFields, addressErrors, addressText, emptyAddress, remainingErrors, type AddressErrors } from './address-form';
import { blockedText, lineProblem } from './CartView';
import { haptic } from './fields';
import { PromoCode } from './PromoCode';
import { SvgIcon } from './SvgIcon';
import { readUpdates, UpdatesFields, type UpdatesDraft } from './Updates';
import { useStock } from './use-stock';
import { firstWay, PaymentOptions, wholePrice } from './PaymentOptions';
import { Button, ChoiceCard, LocalPreviewNotice, Notice, Spinner, StepBack, StepNext, Steps } from './ui';

interface Props {
  locale: string;
  availability: Record<string, Availability>;
  /** Paths for the icons named in shipping.json and payment-methods.json. */
  icons: Record<string, string>;
  localCode: string;
}

/** The steps up to this one, kept with the page's place in the browser's history so Back goes one step back. */
const trail = (): Step[] => (history.state as { checkout?: Step[] } | null)?.checkout ?? ['address'];

export default function Checkout({ locale, availability, icons, localCode }: Props) {
  const i18n = createI18n(locale);
  const { t, l, href, price, sum, charged, sizeLabel } = i18n;
  const lines = useStore($cart);
  const count = useStore($cartCount);
  const subtotal = useStore($cartSubtotal);
  const promo = useStore($promo);
  const [stock, putStock] = useStock(availability, lines.map((x) => x.id));
  const [api, setApi] = useState<AccountBackend | null>();
  const [account, setAccount] = useState<Account | null>();
  const [address, setAddress] = useState<Address>(emptyAddress());
  const [editing, setEditing] = useState(true);
  const [saveAddress, setSaveAddress] = useState(true);
  const [method, setMethod] = useState('');
  const [payBy, setPayBy] = useState('');
  const [payFirst, setPayFirst] = useState('');
  const [errors, setErrors] = useState<AddressErrors>({});
  const [shake, setShake] = useState(0);
  // The number starts as the one for the courier; the parcel may go to someone else.
  const [updates, setUpdates] = useState<UpdatesDraft>();
  const [updatesShake, setUpdatesShake] = useState(0);
  const [step, setStep] = useState<Step>('address');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  /** A second tap before the button shows it is busy must not order twice. */
  const sending = useRef(false);
  const ordered = useRef(false);

  useEffect(() => {
    accountBackend().then(async (b) => {
      setApi(b);
      const me = b ? await b.current() : null;
      setAccount(me);
      if (me) {
        const saved = me.address && deliveryCountries.includes(me.address.country) ? me.address : undefined;
        setAddress(saved ?? emptyAddress(me.name));
        // A saved address its country can deliver to shows as a card; the form opens otherwise.
        setEditing(!isComplete(saved));
        setSaveAddress(!me.address);
      }
      const draft = draftFor(keptDraft(), me, isComplete(me?.address));
      if (!draft) return;
      setAddress(draft.address);
      setEditing(draft.editing || !isComplete(draft.address, !me));
      setSaveAddress(draft.saveAddress);
      setMethod(draft.method);
      setPayBy(draft.payBy);
      setPayFirst(draft.payFirst);
      setUpdates(draft.updates);
      // On the same step after a reload, or when only the language changed.
      if (!isComplete(draft.address, !me)) return;
      if (history.state?.checkout) setStep(trail().at(-1)!);
      else if (draft.locale !== locale) show(draft.step);
    });
  }, []);

  useEffect(() => {
    if (!api || account === undefined || ordered.current) return;
    keepDraft({ ...(account ? { of: account.email } : {}), locale, step, address, editing, saveAddress, method, payBy, payFirst, updates });
  }, [api, account, step, address, editing, saveAddress, method, payBy, payFirst, updates]);

  const ready = isComplete(address, !account);
  useEffect(() => {
    const back = () => {
      if (ordered.current) return;
      setError('');
      setStep(ready ? trail().at(-1)! : 'address');
    };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, [ready]);
  /** Opens a step. Going on adds to the browser's history, and going back uses it. */
  function show(next: Step) {
    const [way, to] = [trail(), STEPS.indexOf(next)];
    const known = way.indexOf(next);
    if (known >= 0) {
      if (known < way.length - 1) history.go(known - way.length + 1);
    } else for (const s of STEPS.slice(way.length, to + 1)) history.pushState({ ...history.state, checkout: [...trail(), s] }, '');
    setStep(next);
  }

  // Each step starts at the top on phones.
  useEffect(() => {
    document.getElementById('checkout-steps')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [step]);

  if (api === null) return <Notice>{t('auth.unavailable')}</Notice>;
  if (api === undefined || account === undefined) return <Spinner label={t('common.loading')} />;

  const card = 'mx-auto mt-4 flex w-full max-w-xl animate-rise-in flex-col items-center gap-4 rounded-[1.75rem] border border-outline-variant/60 px-6 py-12 text-center';
  const pill = 'state-layer press-morph inline-flex h-12 items-center gap-2 rounded-full px-6 text-label-l font-medium tracking-[0.16em] uppercase';

  if (lines.length === 0 && !done)
    return (
      <section class={card}>
        <span class="grid size-16 place-items-center rounded-full bg-surface-container text-on-surface-variant">
          <SvgIcon name="shopping-bag-outline-rounded" class="size-8" />
        </span>
        <h1 class="font-display text-headline-m">{t('checkout.emptyTitle')}</h1>
        <p class="max-w-md text-body-l text-on-surface-variant">{t('checkout.empty')}</p>
        <a href={href('/')} data-ripple class={`${pill} mt-2 bg-inverse-surface text-inverse-on-surface`}>
          {t('common.keepShopping')}
          <SvgIcon name="arrow-forward-rounded" class="size-5" />
        </a>
      </section>
    );

  const guest = !account;
  const accepted = guest ? guestPayments() : shopPayments;
  const signIn = href(`/account/sign-in/?next=${encodeURIComponent(location.pathname)}`);
  if (!accepted)
    return (
      <section class={card}>
        <span class="grid size-16 place-items-center rounded-full bg-surface-container text-on-surface-variant">
          <SvgIcon name="lock-outline-rounded" class="size-8" />
        </span>
        <h1 class="font-display text-headline-m">{t('checkout.signInFirst')}</h1>
        <p class="max-w-md text-body-l text-on-surface-variant">{t('checkout.signInLead')}</p>
        <div class="flex flex-wrap justify-center gap-3 pt-2">
          <a href={signIn} data-ripple class={`${pill} bg-inverse-surface text-inverse-on-surface`}>
            {t('auth.signIn')}
          </a>
          <a href={signIn.replace('sign-in', 'sign-up')} data-ripple class={`${pill} border border-outline-variant`}>
            {t('auth.signUp')}
          </a>
        </div>
      </section>
    );

  // What the address can be delivered by; the price is not known before it is complete.
  const options = deliveryOptions(address, subtotal);
  const chosen = options.find((o) => o.method.id === method) ?? options[0];
  const known = chosen && isComplete(address, guest) ? chosen : undefined;
  /** What the promo code takes off: known for delivery only once its price is. */
  const { off, short, offDelivery } = promoOn(promo, subtotal, known?.cost);
  const total = subtotal + (known?.cost ?? 0) - off;
  // Ways to pay depend on where the shopper is, where it goes and how much it is.
  const question = { payer: pageCountry(), receiver: address.country, area: known?.area, cents: Math.round(total * 100), delivery: offDelivery && !short ? 0 : Math.round((known?.cost ?? 0) * 100) };
  const ways = known ? waysToPay(question, accepted) : [];
  // What the shop keeps for people it knows, such as paying on delivery.
  const forAccounts = guest && known ? waysToPay(question).filter((w) => !ways.some((x) => x.method === w.method)) : [];
  const way = ways.find((w) => w.method === payBy) ?? ways[0];
  // What is paid before it leaves, when the courier collects the rest.
  const before = firstWay(way, payFirst);
  const online = !!before || (!!way && !!paymentMethod(way.method)?.online);
  // Once the way to pay is on screen, the total is the exact amount it asks for.
  const exact = step !== 'address' && way ? i18n.money(wholePrice(way, before), way.currency) : undefined;
  const payNow = before ? i18n.money(before.amount, before.currency) : exact;
  const totalText = exact && way!.currency === i18n.currency ? exact : sum(total);
  const closed = useStore($closed);
  const needsAccount = !ways.length && forAccounts.length > 0;
  const blocked = closed || lines.some((line) => lineProblem(line, stock));
  const at = STEPS.indexOf(step);

  const fail = () => {
    setShake((n) => n + 1);
    haptic([30, 40, 30]);
  };
  const checkAddress = () => {
    const missing = addressErrors(address, i18n, guest);
    setErrors(missing);
    if (Object.keys(missing).length) {
      setEditing(true);
      fail();
      const first = Object.keys(missing)[0]!;
      window.setTimeout(() => document.getElementById(`addr-${first}`)?.focus(), 50);
      return false;
    }
    if (!options.length) {
      const cities = new Intl.ListFormat(i18n.intl).format(namedCities(address.country));
      const place = cleanAddress(address).city ?? i18n.country(address.country);
      setError(cities && !coversCountry(address.country) ? t('checkout.error.areaCities', { place, cities }) : t('checkout.error.area', { place }));
      setEditing(true);
      fail();
      return false;
    }
    return true;
  };
  const draft = updates ?? { channel: '', phone: cleanAddress(address).phone ?? '' };
  const wanted = readUpdates(draft, address.country);
  const checkUpdates = () => {
    if (wanted !== false) return true;
    setUpdatesShake((n) => n + 1);
    haptic([30, 40, 30]);
    window.setTimeout(() => document.getElementById('updates-phone')?.focus(), 50);
    return false;
  };
  const go = (next: Step) => {
    setError('');
    if (STEPS.indexOf(next) > 0 && !checkAddress()) return show('address');
    if (next === 'review' && !checkUpdates()) return show('method');
    haptic(6);
    show(next);
  };

  const place = async (e: Event) => {
    e.preventDefault();
    if (step !== 'review') return go(STEPS[at + 1]!);
    if (sending.current) return;
    if (!checkAddress() || !chosen) return show('address');
    if (wanted === false) return show('method');
    if (needsAccount) return fail();
    if (!$online.get()) {
      setError(t('checkout.error.connection'));
      return fail();
    }
    if (blocked) {
      setError(closed ? t('checkout.error.suspended') : blockedText(lines, stock, i18n));
      return fail();
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const clean = cleanAddress(address);
      if (saveAddress && !guest) await api.updateAccount({ address: clean });
      const asked = {
        items: lines.map((line) => ({ productId: line.id, size: line.size, color: line.color, quantity: line.quantity })),
        shipping: { method: chosen.method.id, address: clean },
        itemsCents: Math.round($cartSubtotal.get() * 100),
        shippingCents: Math.round(chosen.cost * 100),
        ...(promo && !short ? { promo: promo.code, offCents: Math.round(off * 100) } : {}),
        ...(way ? { payment: { method: way.method, country: pageCountry(), ...(before ? { first: { method: before.method, cents: way.first!.cents } } : {}) } } : {}),
        ...(wanted ? { updates: wanted } : {}),
        locale,
      };
      const order = await api.placeOrder({ ...asked, attempt: await attemptFor(asked) }, guest);
      // The order is kept from here on: if the payment page cannot open, the
      // order page offers to pay again.
      const page = online ? await api.startPayment(order.orderId).then((r) => r.url, () => undefined) : undefined;
      ordered.current = true;
      dropDraft();
      setBusy(false);
      setDone(true);
      haptic([10, 40, 10]);
      // Let the tick land before the order page opens.
      window.setTimeout(async () => {
        clearCart();
        $promo.set(undefined);
        attemptOver();
        // The order takes the place of the checkout in the browser's history, so
        // Back from the payment page opens it, still to be paid, and not an empty bag.
        const to = href(`/account/order/?id=${encodeURIComponent(order.orderId)}`);
        const steps = trail().length - 1;
        if (steps)
          await new Promise((on) => {
            addEventListener('popstate', on, { once: true });
            window.setTimeout(on, 400);
            history.go(-steps);
          });
        if (!page) return location.replace(`${to}&placed=1`);
        history.replaceState(null, '', to);
        location.assign(page);
      }, 700);
    } catch (err) {
      if (err instanceof AccountError && err.stock) putStock(err.stock);
      const aboutCode = err instanceof AccountError && err.key.startsWith('promo.error.');
      heedRefusal(err);
      if (aboutCode) setError([promoProblem(err, i18n), t($promo.get() ? 'promo.checkTotal' : 'promo.takenOff')].join(' '));
      else setError(t(!(err instanceof AccountError) ? 'auth.error.generic' : err.key === 'connection.error' ? 'checkout.error.connection' : err.key));
      sending.current = false;
      setBusy(false);
      fail();
    }
  };

  const kept = cleanAddress(address);
  /** Ways to pay that ask for an account, and where to get one. */
  const withAccount = (key: string) => (
    <p class="text-body-m text-on-surface-variant">
      {t(key, { ways: new Intl.ListFormat(i18n.intl).format(forAccounts.map((w) => l(paymentMethod(w.method)?.label))) })}{' '}
      <a href={signIn} class="font-medium text-on-surface underline decoration-outline underline-offset-4">
        {t('auth.signIn')}
      </a>
    </p>
  );
  const deliverTo = [kept.name, ...addressText(kept, i18n), ...(kept.phone ? [kept.phone] : [])];

  return (
    <form onSubmit={place} class="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-8" noValidate>
      <header class="flex flex-wrap items-end justify-between gap-3 px-1 lg:col-span-2">
        <h1 class="animate-rise-in font-display text-display-s leading-none">{t('checkout.title')}</h1>
        <span class="inline-flex items-center gap-1.5 text-label-m tracking-[0.16em] text-on-surface-variant uppercase">
          <SvgIcon name="lock-outline-rounded" class="size-4" />
          {t('checkout.secure')}
        </span>
      </header>

      <div id="checkout-steps" class="flex min-w-0 scroll-mt-24 flex-col gap-5 max-lg:order-2">
        {/* Where you are: completed steps can be reopened */}
        <Steps steps={STEPS.map((id) => ({ id, label: t(`checkout.step.${id}`) }))} at={step} label={t('checkout.steps')} onGo={go} />

        <LocalPreviewNotice i18n={i18n} code={localCode} />

        <section key={step} class="flex animate-rise-in flex-col gap-5 rounded-[1.75rem] border border-outline-variant/60 p-5 sm:p-7">
          {step === 'address' && (
            <>
              <div class="flex flex-col gap-1">
                <h2 class="font-display text-headline-s">{t('checkout.delivery')}</h2>
                {account ? (
                  <p class="flex items-center gap-2 text-body-m text-on-surface-variant">
                    <SvgIcon name="mail-outline-rounded" class="size-4 shrink-0" />
                    <span class="break-all">{t('checkout.signedInAs', { email: account.email || t('account.noEmail') })}</span>
                  </p>
                ) : (
                  <p class="text-body-m text-on-surface-variant">
                    {t('checkout.noAccount')}{' '}
                    <a href={signIn} class="font-medium whitespace-nowrap text-on-surface underline decoration-outline underline-offset-4 transition-[text-decoration-color] duration-(--duration-effects) hover:decoration-on-surface">
                      {t('checkout.haveAccount')}
                    </a>
                  </p>
                )}
              </div>
              {editing ? (
                <>
                  <AddressFields
                    i18n={i18n}
                    value={address}
                    onChange={(a) => (setAddress(a), setError(''), setErrors((e) => remainingErrors(e, a, i18n, guest)))}
                    reach={guest}
                    errors={errors}
                    shake={shake}
                    onLeave={(k) => {
                      const wrong = addressErrors(address, i18n, guest)[k];
                      if (wrong) setErrors((e) => ({ ...e, [k]: wrong }));
                    }}
                  />
                  {!guest && (
                    <label class="flex cursor-pointer items-center gap-3 text-body-l">
                      <input type="checkbox" checked={saveAddress} onChange={(e) => setSaveAddress((e.target as HTMLInputElement).checked)} class="size-5 accent-(--md-inverse-surface)" />
                      {t('checkout.saveAddress')}
                    </label>
                  )}
                </>
              ) : (
                <div class="flex items-start justify-between gap-4 rounded-2xl bg-surface-container-low p-4">
                  <span class="flex gap-3">
                    <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-on-surface-variant">
                      <SvgIcon name="location-on-outline-rounded" class="size-5" />
                    </span>
                    <address class="text-body-l not-italic">
                      {deliverTo.map((x, i) => (
                        <span key={i} class={`block ${i === 0 ? 'font-medium' : ''}`}>
                          {x}
                        </span>
                      ))}
                    </address>
                  </span>
                  <button type="button" data-ripple onClick={() => setEditing(true)} class="state-layer press-morph inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-outline-variant px-4 text-label-l">
                    <SvgIcon name="edit-outline-rounded" class="size-4" />
                    {t('common.edit')}
                  </button>
                </div>
              )}
              {error && <Notice tone="error">{error}</Notice>}
              <div class="flex justify-end pt-1"><StepNext label={t('checkout.toMethod')} /></div>
            </>
          )}

          {step === 'method' && (
            <>
              <div class="flex flex-col gap-1">
                <h2 class="font-display text-headline-s">{t('checkout.method')}</h2>
                <p class="flex items-center gap-2 text-body-m text-on-surface-variant">
                  <SvgIcon name="location-on-outline-rounded" class="size-4 shrink-0" />
                  {[kept.city, i18n.country(kept.country)].filter(Boolean).join(', ')}
                </p>
              </div>
              <div class="flex flex-col gap-2.5" role="radiogroup" aria-label={t('checkout.method')}>
                {options.map(({ method: m, days, freeOver, cost }) => (
                  <ChoiceCard
                    key={m.id}
                    name="method"
                    value={m.id}
                    checked={m.id === chosen?.method.id}
                    onPick={() => setMethod(m.id)}
                    icon={icons[m.icon]}
                    title={l(m.label)}
                    detail={t('checkout.days', { from: days[0], to: days[1] })}
                    note={freeOver !== undefined && cost > 0 ? t('checkout.freeOver', { amount: price(freeOver) }) : undefined}
                    amount={cost === 0 ? t('checkout.free') : sum(cost)}
                  />
                ))}
              </div>
              {messageChannels().length > 0 && (
                <UpdatesFields i18n={i18n} value={draft} onChange={(change) => (setUpdates((u) => ({ ...(u ?? draft), ...change })), setUpdatesShake(0))} country={address.country} shake={updatesShake}>
                  <h3 class="text-title-m font-medium">{t('updates.title')}</h3>
                  <p class="text-body-m text-on-surface-variant">{t('updates.lead')}</p>
                </UpdatesFields>
              )}
              <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                <StepBack label={t('common.back')} onClick={() => go('address')} />
                <StepNext label={t('checkout.toReview')} />
              </div>
            </>
          )}

          {step === 'review' && (
            <>
              <h2 class="font-display text-headline-s">{t('checkout.step.review')}</h2>
              <dl class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
                <div class="flex flex-col gap-1 rounded-2xl bg-surface-container-low p-4">
                  <dt class="flex items-center justify-between gap-2 text-label-m tracking-[0.18em] text-on-surface-variant uppercase">
                    {t('order.deliverTo')}
                    <button type="button" class="text-label-m tracking-normal normal-case underline underline-offset-4" onClick={() => (setEditing(true), go('address'))}>
                      {t('common.edit')}
                    </button>
                  </dt>
                  <dd class="text-body-m">{deliverTo.join(', ')}</dd>
                </div>
                <div class="flex flex-col gap-1 rounded-2xl bg-surface-container-low p-4">
                  <dt class="flex items-center justify-between gap-2 text-label-m tracking-[0.18em] text-on-surface-variant uppercase">
                    {t('order.method')}
                    <button type="button" class="text-label-m tracking-normal normal-case underline underline-offset-4" onClick={() => go('method')}>
                      {t('common.edit')}
                    </button>
                  </dt>
                  <dd class="text-body-m">
                    {chosen && [l(chosen.method.label), t('checkout.days', { from: chosen.days[0], to: chosen.days[1] })].join(' · ')}
                    {wanted && <span class="block text-on-surface-variant">{[t('updates.title'), t('updates.on', { channel: l(channelById(wanted.channel)!.label), phone: wanted.phone })].join(' · ')}</span>}
                  </dd>
                </div>
              </dl>
              {ways.length > 0 ? (
                <div class="flex flex-col gap-3">
                  <h3 class="text-title-m font-medium">{t('payment.how')}</h3>
                  <PaymentOptions i18n={i18n} ways={ways} value={way?.method} onChange={setPayBy} first={payFirst} onFirst={setPayFirst} total={question.cents} icons={icons} />
                  {forAccounts.length > 0 && withAccount('checkout.forAccounts')}
                </div>
              ) : needsAccount ? (
                <div class="flex items-start gap-3 rounded-2xl border border-outline-variant/60 p-4">
                  <SvgIcon name="person-outline-rounded" class="mt-0.5 size-5 shrink-0 text-on-surface-variant" />
                  {withAccount('checkout.onlyAccounts')}
                </div>
              ) : (
                <div class="flex items-start gap-3 rounded-2xl border border-outline-variant/60 p-4">
                  <SvgIcon name="payments-outline-rounded" class="mt-0.5 size-5 shrink-0 text-on-surface-variant" />
                  <span class="flex flex-col gap-0.5">
                    <span class="text-title-m">{t('checkout.payment')}</span>
                    <span class="text-body-m text-on-surface-variant">{t('checkout.paymentNote')}</span>
                  </span>
                </div>
              )}
              {error && <Notice tone="error">{error}</Notice>}
              {blocked && !error && <Notice tone="error">{closed ? t('checkout.error.suspended') : blockedText(lines, stock, i18n)}</Notice>}
              <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                <StepBack label={t('common.back')} onClick={() => go('method')} />
                <Button type="submit" variant="inverse" busy={busy} done={done} disabled={blocked || needsAccount} class="h-14 min-w-56 rounded-full tracking-[0.16em] uppercase">
                  {online ? t('payment.pay', { amount: payNow! }) : `${t('checkout.place')} · ${totalText}`}
                </Button>
              </div>
              {blocked && (
                <a href={href('/cart/')} class="text-center text-label-l font-medium underline underline-offset-4">
                  {t('checkout.backToBag')}
                </a>
              )}
            </>
          )}
        </section>
      </div>

      {/* The order: beside the steps on wide screens, a fold-out bar on phones */}
      <aside aria-labelledby="checkout-summary" class="lux-stats flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.75rem] p-4 text-on-night [animation-delay:120ms] max-lg:order-1 sm:p-6 lg:sticky lg:top-24">
        <button type="button" class="flex items-center justify-between gap-3 text-left lg:pointer-events-none" aria-expanded={summaryOpen} aria-controls="checkout-summary-body" onClick={() => setSummaryOpen((o) => !o)}>
          <span class="flex flex-col">
            <span id="checkout-summary" class="font-display text-headline-s">
              {t('checkout.review')}
            </span>
            <span class="text-label-m tracking-[0.16em] text-on-night/65 uppercase">{t('cart.pieces', { count })}</span>
          </span>
          <span class="flex items-center gap-2">
            <span class="font-display text-headline-s whitespace-nowrap tabular-nums lg:hidden">{totalText}</span>
            <SvgIcon name="expand-more-rounded" class={`size-6 transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) lg:hidden ${summaryOpen ? 'rotate-180' : ''}`} />
          </span>
        </button>
        <div id="checkout-summary-body" class={`flex-col gap-4 lg:flex ${summaryOpen ? 'flex animate-rise-in' : 'hidden'}`}>
          <ul class="flex max-h-72 flex-col gap-3 overflow-y-auto overscroll-contain pr-1">
            {lines.map((line) => {
              const problem = lineProblem(line, stock);
              return (
                <li key={lineKey(line)} class="flex items-center gap-3">
                  <span class="relative shrink-0">
                    <img src={line.image} alt="" width={56} height={56} class="size-14 rounded-xl object-cover" />
                    {line.quantity > 1 && <span class="absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-on-night px-1 text-[0.6875rem] font-semibold text-night tabular-nums">{line.quantity}</span>}
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="truncate text-label-l font-medium">{l(line.name)}</span>
                    <span class="truncate text-label-m text-on-night/70">
                      {l(line.colorLabel)} · {sizeLabel(line.size)}
                    </span>
                    {problem && <span class="text-label-m font-medium text-[#ffb4ab]">{t(problem.key, { count: problem.left })}</span>}
                  </span>
                  <span class="shrink-0 text-label-l whitespace-nowrap tabular-nums">{price(line.unitPrice * line.quantity)}</span>
                </li>
              );
            })}
          </ul>
          <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 border-t border-white/15 pt-4 text-body-m">
            <dt class="text-on-night/80">{t('cart.subtotal')}</dt>
            <dd class="text-right whitespace-nowrap tabular-nums">{sum(subtotal)}</dd>
            {off > 0 && !offDelivery && (
              <>
                <dt class="animate-rise-in text-on-night/80">{t('promo.line', { code: promo!.code })}</dt>
                <dd class="animate-rise-in text-right whitespace-nowrap text-(--chart-1) tabular-nums">−{sum(off)}</dd>
              </>
            )}
            <dt class="text-on-night/80">
              {t('checkout.shippingCost')}
              {known && ` · ${l(known.method.label)}`}
            </dt>
            <dd class="text-right tabular-nums">{offDelivery && !short ? t('checkout.free') : !known ? t('checkout.deliveryPending') : known.cost === 0 ? t('checkout.free') : sum(known.cost)}</dd>
          </dl>
          <PromoCode i18n={i18n} subtotal={subtotal} />
          <div class="flex items-end justify-between gap-4 border-t border-white/15 pt-4">
            <span class="text-label-m tracking-[0.16em] text-on-night/65 uppercase">{t(known ? 'checkout.total' : 'cart.subtotal')}</span>
            <span key={total} class="animate-fade-in font-display text-headline-l whitespace-nowrap lining-nums tabular-nums">
              {totalText}
            </span>
          </div>
          {exact && before && (
            <dl key={before.amount} class="grid animate-fade-in grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 rounded-2xl bg-white/10 p-3.5 text-body-m">
              <dt class="font-medium">{t('payment.first.today')}</dt>
              <dd class="text-right font-medium whitespace-nowrap tabular-nums">{payNow}</dd>
              <dt class="text-on-night/80">{t('payment.first.door')}</dt>
              <dd class="text-right whitespace-nowrap tabular-nums">{i18n.money(way!.amount, way!.currency)}</dd>
            </dl>
          )}
          {(exact ? way!.currency === i18n.currency && (!before || before.currency === way!.currency) && exact !== price(total) : sum(total) !== price(total)) && <p class="text-label-m opacity-80">{t('payment.exact')}</p>}
          {charged(0) && (!exact || way!.currency !== i18n.currency) && <p class="text-body-s text-on-night/75">{t('checkout.charged', { amount: charged(total)!, currency: i18n.currency })}</p>}
        </div>
      </aside>
    </form>
  );
}
