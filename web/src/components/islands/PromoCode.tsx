// The promo code of the bag, in the dark summary of the bag and of the
// checkout: a line that opens a field, then a ticket for the code that is in.
// What the code gives is asked again each time a page opens, since the shop
// may have stopped it meanwhile.
import { useStore } from '@nanostores/preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Order } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { askPromo, givesText, limits, promoProblem, promosOn } from '@/lib/promos';
import { $online } from '@/stores/connection';
import { $promo, addPromo, heedRefusal, promoOn } from '@/stores/promo';
import { Field, haptic, LoadingIndicator, Reveal } from './fields';
import { SvgIcon } from './SvgIcon';

/** The line about its code in an order's amounts. */
export function promoLine({ promo }: Pick<Order, 'promo'>, t: I18n['t'], cents: (n: number) => string): [string, string][] {
  return promo ? [[t('promo.line', { code: promo.code }), promo.gives === 'delivery' ? t('promo.freeDelivery') : `−${cents(promo.cents)}`]] : [];
}

export function PromoCode({ i18n, subtotal }: { i18n: I18n; subtotal: number }) {
  const { t, price } = i18n;
  const promo = useStore($promo);
  const online = useStore($online);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!promosOn || !promo || !online) return;
    askPromo(promo.code).then(
      (now) => $promo.set(now),
      (e: unknown) => {
        heedRefusal(e);
        if ($promo.get()) return;
        setError(promoProblem(e, i18n));
        setOpen(true);
      },
    );
  }, [online]);
  useEffect(() => {
    if (open && !error) field.current?.focus({ preventScroll: true });
  }, [open]);
  if (!promosOn) return null;

  const add = async () => {
    if (busy) return;
    if (!typed.trim()) return setError(t('promo.error.empty')), setShake((n) => n + 1);
    setBusy(true);
    setError('');
    try {
      await addPromo(typed);
      setTyped('');
      setOpen(false);
      haptic([10, 40, 10]);
    } catch (e) {
      setError(promoProblem(e, i18n));
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
    }
    setBusy(false);
  };

  if (promo) {
    const { short } = promoOn(promo, subtotal);
    return (
      <div key={promo.code} class="promo-ticket relative flex animate-pop-in items-center gap-4 rounded-2xl bg-white/10 py-3 pr-2 pl-4 [--at:3.5rem]" role="status">
        <SvgIcon name={short ? 'confirmation-number-outline-rounded' : 'confirmation-number-rounded'} class="size-6 shrink-0 text-(--chart-1)" />
        <span aria-hidden="true" class="promo-cut absolute inset-y-3 left-(--at) border-white/30" />
        <span class="flex min-w-0 flex-1 flex-col pl-2">
          <span class="truncate text-title-m font-medium tracking-[0.12em]">{promo.code}</span>
          <span class="text-body-m text-on-night/80">{short ? t('promo.short', { amount: price(short), what: givesText(promo, i18n, price) }) : [givesText(promo, i18n, price), promo.who !== 'all' && t(`promo.for.${promo.who}`)].filter(Boolean).join(' · ')}</span>
        </span>
        <button type="button" data-ripple class="state-layer press-morph grid size-10 shrink-0 place-items-center rounded-full" aria-label={t('promo.remove', { code: promo.code })} data-tooltip={t('cart.removeShort')} onClick={() => ($promo.set(undefined), haptic(8))}>
          <SvgIcon name="close-rounded" class="size-5" />
        </button>
      </div>
    );
  }
  return (
    <div class="scheme-dark">
      <Reveal open={!open}>
        <button type="button" data-ripple disabled={!online} onClick={() => setOpen(true)} class="state-layer press-morph -mx-2 inline-flex h-11 items-center gap-2.5 rounded-full pr-4 pl-2 text-label-l font-medium text-on-night disabled:opacity-60">
          <SvgIcon name="confirmation-number-outline-rounded" class="size-5 text-(--chart-1)" />
          {t('promo.add')}
        </button>
      </Reveal>
      <Reveal open={open}>
        {/* Inside the form of the checkout, Enter would go to its next step. */}
        <div
          class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2.5 pt-2 text-on-surface"
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return;
            e.preventDefault();
            void add();
          }}
        >
          <Field label={t('promo.code')} value={typed} onInput={(v) => (setTyped(v.toUpperCase()), setError(''))} inputRef={field} autoComplete="off" enterKeyHint="done" maxLength={limits.code.max + 8} shake={shake} error={error || undefined} />
          <button type="button" data-ripple aria-busy={busy} onClick={() => void add()} class="state-layer press-morph grid h-14 min-w-20 place-items-center rounded-full bg-on-night px-5 text-label-l font-medium text-night">
            {busy ? <LoadingIndicator class="size-6" label={t('common.loading')} /> : t('promo.use')}
          </button>
        </div>
      </Reveal>
    </div>
  );
}
