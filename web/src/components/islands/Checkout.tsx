import { useStore } from '@nanostores/preact';
import { useEffect, useState } from 'preact/hooks';
import { accountBackend, AccountError, isAddress, type Account, type AccountBackend, type Address } from '@/lib/account';
import { createI18n } from '@/lib/i18n';
import type { Availability } from '@/lib/inventory';
import { shippingMethods, shippingPrice } from '@/lib/site-data';
import { $cart, $cartSubtotal, clearCart } from '@/stores/cart';
import { lineProblem, useStock } from './CartView';
import { SvgIcon } from './SvgIcon';
import { AddressFields, LocalPreviewNotice, Notice, Spinner, emptyAddress, missingAddressFields, remainingErrors, IconCircle, PriceBar, priceBarAction } from './ui';

interface Props {
  locale: string;
  availability: Record<string, Availability>;
  /** Paths for the icons named in shipping.json. */
  methodIcons: Record<string, string>;
  localCode: string;
}

export default function Checkout({ locale, availability, methodIcons, localCode }: Props) {
  const i18n = createI18n(locale);
  const { t, l, href, price, size } = i18n;
  const lines = useStore($cart);
  const subtotal = useStore($cartSubtotal);
  const stock = useStock(availability, lines.map((x) => x.id));
  const [api, setApi] = useState<AccountBackend | null>();
  const [account, setAccount] = useState<Account | null>();
  const [address, setAddress] = useState<Address>(emptyAddress());
  const [saveAddress, setSaveAddress] = useState(true);
  const [method, setMethod] = useState(shippingMethods[0]!.id);
  const [errors, setErrors] = useState<Partial<Record<keyof Address, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    accountBackend().then(async (b) => {
      setApi(b);
      const me = b ? await b.current() : null;
      setAccount(me);
      if (me) {
        setAddress(me.address ?? emptyAddress(me.name));
        setSaveAddress(!me.address);
      }
    });
  }, []);

  if (api === null) return <Notice>{t('auth.unavailable')}</Notice>;
  if (api === undefined || account === undefined) return <Spinner label={t('common.loading')} />;

  if (lines.length === 0)
    return (
      <div class="flex flex-col items-start gap-6 rounded-xl bg-surface-container-low p-8">
        <p class="text-body-l text-on-surface-variant">{t('checkout.empty')}</p>
        <a href={href('/')} data-ripple class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary">
          {t('common.keepShopping')}
        </a>
      </div>
    );

  if (!account) {
    const next = encodeURIComponent(location.pathname);
    return (
      <div class="mx-auto w-full max-w-lg rounded-2xl bg-sand p-2.5 text-on-sand">
        <div class="inset-frame flex flex-col gap-4 p-6 sm:p-8">
          <span class="grid size-14 place-items-center rounded-[18px] bg-sand-raised text-on-sand-raised">
            <SvgIcon name="lock-outline-rounded" class="size-7" />
          </span>
          <h2 class="font-display text-headline-l text-brand">{t('checkout.signInFirst')}</h2>
          <p class="text-body-l">{t('checkout.signInLead')}</p>
          <div class="flex flex-wrap gap-2">
            <a href={href(`/account/sign-in/?next=${next}`)} data-ripple class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary">
              {t('auth.signIn')}
            </a>
            <a href={href(`/account/sign-up/?next=${next}`)} data-ripple class="state-layer press-morph inline-flex h-12 items-center bg-inverse-surface px-6 text-label-l font-medium text-inverse-on-surface">
              {t('auth.signUp')}
            </a>
          </div>
        </div>
      </div>
    );
  }

  const chosen = shippingMethods.find((m) => m.id === method)!;
  const delivery = shippingPrice(chosen, subtotal);
  const blocked = lines.some((line) => lineProblem(line, stock));

  const place = async (e: Event) => {
    e.preventDefault();
    const missing = missingAddressFields(address, i18n);
    setErrors(missing);
    if (Object.keys(missing).length) {
      document.getElementById(`addr-${Object.keys(missing)[0] === 'postalCode' ? 'postal' : Object.keys(missing)[0]}`)?.focus();
      return;
    }
    if (blocked) return setError(t('checkout.error.blocked'));
    setBusy(true);
    setError('');
    try {
      const clean: Address = Object.fromEntries(Object.entries(address).map(([k, v]) => [k, String(v ?? '').trim()]).filter(([, v]) => v !== '')) as unknown as Address;
      if (!isAddress(clean)) throw new AccountError('auth.error.invalid');
      if (saveAddress) await api.updateAccount({ address: clean });
      const order = await api.placeOrder({
        items: lines.map((line) => ({ productId: line.id, size: line.size, color: line.color, quantity: line.quantity })),
        shipping: { method, address: clean },
        locale,
      });
      clearCart();
      if ('vibrate' in navigator) navigator.vibrate([10, 40, 10]);
      location.assign(href(`/account/order/?id=${encodeURIComponent(order.orderId)}&placed=1`));
    } catch (err) {
      setError(t(err instanceof AccountError ? err.key : 'auth.error.generic'));
      setBusy(false);
    }
  };

  const section = 'flex flex-col gap-4 rounded-2xl bg-surface-container-low p-5 sm:p-6';
  const heading = (n: number, label: string) => (
    <h2 class="flex items-center gap-3 text-title-l font-medium">
      <span class="grid size-8 place-items-center rounded-full bg-primary text-label-l text-on-primary">{n}</span>
      {label}
    </h2>
  );

  return (
    <form onSubmit={place} class="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_24rem]" noValidate>
      <div class="flex flex-col gap-3">
        <LocalPreviewNotice i18n={i18n} code={localCode} />
        <section class={section}>
          {heading(1, t('checkout.contact'))}
          <p class="flex items-center gap-3 text-body-l">
            <SvgIcon name="mail-outline-rounded" class="text-on-surface-variant" />
            <span class="break-all">{account.email || t('account.noEmail')}</span>
          </p>
        </section>

        <section class={section}>
          {heading(2, t('checkout.delivery'))}
          <AddressFields i18n={i18n} value={address} onChange={(a) => (setAddress(a), setErrors((e) => remainingErrors(e, a)))} errors={errors} />
          <label class="flex cursor-pointer items-center gap-3 text-body-l">
            <input type="checkbox" checked={saveAddress} onChange={(e) => setSaveAddress((e.target as HTMLInputElement).checked)} class="size-5 accent-primary" />
            {t('checkout.saveAddress')}
          </label>
        </section>

        <section class={section}>
          {heading(3, t('checkout.method'))}
          <div class="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('checkout.method')}>
            {shippingMethods.map((m) => {
              const cost = shippingPrice(m, subtotal);
              return (
                <label key={m.id} class="cursor-pointer">
                  <input type="radio" name="method" value={m.id} checked={method === m.id} onChange={() => setMethod(m.id)} class="peer sr-only" />
                  <span class="state-layer flex h-full items-center gap-3 rounded-lg-inc border border-outline-variant p-4 transition-colors peer-checked:border-primary peer-checked:bg-secondary-container peer-checked:text-on-secondary-container peer-focus-visible:outline-3 peer-focus-visible:outline-secondary">
                    <IconCircle body={methodIcons[m.icon]} />
                    <span class="flex flex-1 flex-col">
                      <span class="text-title-m font-medium">{l(m.label)}</span>
                      <span class="text-body-m opacity-80">{t('checkout.days', { from: m.days[0], to: m.days[1] })}</span>
                      {m.freeOver !== undefined && cost > 0 && <span class="text-label-m opacity-80">{t('checkout.freeOver', { amount: price(m.freeOver) })}</span>}
                    </span>
                    <span class="text-title-m">{cost === 0 ? t('checkout.free') : price(cost)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>

        <section class={section}>
          {heading(4, t('checkout.payment'))}
          <p class="text-body-m text-on-surface-variant">{t('checkout.paymentNote')}</p>
        </section>
      </div>

      {/* Summary: the original sand card, sticky beside the form on wide screens */}
      <aside class="rounded-2xl bg-sand p-2.5 text-on-sand lg:sticky lg:top-32">
        <div class="inset-frame flex flex-col gap-4 p-3 pt-5">
          <h2 class="px-2 font-display text-headline-s">{t('checkout.review')}</h2>
          <ul class="flex flex-col gap-3 px-2">
            {lines.map((line) => {
              const problem = lineProblem(line, stock);
              return (
                <li key={`${line.id}|${line.color}|${line.size}`} class="flex gap-3">
                  <img src={line.image} alt="" width={64} height={64} class="size-16 shrink-0 rounded-md object-cover" />
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="truncate text-title-s font-medium">{l(line.name)}</span>
                    <span class="text-body-s opacity-80">
                      {l(line.colorLabel)} · {t('cart.size', { size: size(line.size) })} · × {line.quantity}
                    </span>
                    {problem && <span class="text-label-m font-medium text-error">{t(problem.key, { count: problem.left })}</span>}
                  </span>
                  <span class="text-title-s">{price(line.unitPrice * line.quantity)}</span>
                </li>
              );
            })}
          </ul>
          <dl class="mx-2 grid grid-cols-[1fr_auto] gap-y-2 border-t border-on-sand/15 pt-4 text-body-l">
            <dt>{t('cart.subtotal')}</dt>
            <dd class="text-right">{price(subtotal)}</dd>
            <dt>{t('checkout.shippingCost')}</dt>
            <dd class="text-right">{delivery === 0 ? t('checkout.free') : price(delivery)}</dd>
          </dl>
          {error && <Notice tone="error">{error}</Notice>}
          {blocked && !error && <Notice tone="error">{t('checkout.error.blocked')}</Notice>}
          <PriceBar label={t('checkout.total')} amount={price(subtotal + delivery)}>
            <button type="submit" data-ripple disabled={busy || blocked} aria-busy={busy || undefined} class={priceBarAction}>
              {busy && <span class="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />}
              {busy ? t('checkout.placing') : t('checkout.place')}
              {!busy && <SvgIcon name="arrow-forward-rounded" class="size-5" />}
            </button>
          </PriceBar>
          {blocked && (
            <a href={href('/cart/')} class="pb-1 text-center text-label-l font-medium underline">
              {t('cart.title')}
            </a>
          )}
        </div>
      </aside>
    </form>
  );
}
