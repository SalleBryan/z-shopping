// The bag: each piece as an editorial card (photo, brand, name, colour and
// size, quantity), with "Save for later" (moves it to favourites) and remove
// with undo. Beside it, a summary with how far the bag is from free delivery
// (the shop's shipping.json, for the shopper's country) and the way to checkout;
// on phones a slim checkout bar stays at the bottom while the summary is out
// of view.
import { useStore } from '@nanostores/preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createI18n, type I18n } from '@/lib/i18n';
import { pageCountry } from '@/lib/market';
import { variantStock, type Availability } from '@/lib/inventory';
import { countryDelivery } from '@/lib/delivery-areas';
import { $cart, $cartCount, $cartSubtotal, lineKey, MAX_QUANTITY, removeLine, setQuantity, type CartLine } from '@/stores/cart';
import { $online } from '@/stores/connection';
import { $closed } from '@/stores/offers';
import { $favoriteCount, $favoriteIds, toggleFavorite } from '@/stores/favorites';
import { $promo, promoOn } from '@/stores/promo';
import { haptic } from './fields';
import { PromoCode } from './PromoCode';
import { SvgIcon } from './SvgIcon';
import { QuantityStepper } from './ui';
import { useStock } from './use-stock';

/** Why a line cannot be ordered as it stands, if it cannot. */
export function lineProblem(line: CartLine, stock: Record<string, Availability>) {
  const s = variantStock(stock[line.id], line.color, line.size);
  if (s.state === 'out_of_stock') return { key: 'cart.soldOut' as const, left: 0 };
  if (s.left !== undefined && line.quantity > s.left) return { key: 'cart.onlyLeft' as const, left: s.left };
  return null;
}

/** Which pieces keep the bag from being ordered, and what to do about them. */
export function blockedText(lines: CartLine[], stock: Record<string, Availability>, { t, l, intl }: I18n): string {
  const names = (key: string) => new Intl.ListFormat(intl).format([...new Set(lines.filter((x) => lineProblem(x, stock)?.key === key).map((x) => l(x.name)))]);
  const [gone, many] = [names('cart.soldOut'), names('cart.onlyLeft')];
  return [gone && t('cart.blockedGone', { names: gone }), many && t('cart.blockedMany', { names: many })].filter(Boolean).join(' ');
}

const UNDO_MS = 6000;

interface Props {
  locale: string;
  availability: Record<string, Availability>;
}

export default function CartView({ locale, availability }: Props) {
  const i18n = createI18n(locale);
  const { t, l, price, sum, href, sizeLabel, country } = i18n;
  const lines = useStore($cart);
  const count = useStore($cartCount);
  const subtotal = useStore($cartSubtotal);
  const promo = useStore($promo);
  const saved = useStore($favoriteIds);
  const favourites = useStore($favoriteCount);
  const [stock] = useStock(availability, lines.map((x) => x.id));
  const closed = useStore($closed);
  const online = useStore($online);
  const blocked = !online || closed || lines.some((line) => lineProblem(line, stock));
  const [undo, setUndo] = useState<{ line: CartLine; index: number; kind: 'removed' | 'saved'; favAdded: boolean } | null>(null);
  const [barOn, setBarOn] = useState(false);
  const summaryButton = useRef<HTMLElement>(null);
  const undoTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const el = summaryButton.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setBarOn(!e!.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [lines.length > 0, blocked]);

  const takeOut = (line: CartLine, kind: 'removed' | 'saved') => {
    const index = lines.findIndex((x) => lineKey(x) === lineKey(line));
    const favAdded = kind === 'saved' && !saved.has(line.id);
    if (favAdded) toggleFavorite({ id: line.id, name: line.name, brand: line.brand, price: line.unitPrice, image: line.image, alt: line.name, path: line.path });
    removeLine(lineKey(line));
    haptic(kind === 'saved' ? [8, 30, 8] : 10);
    setUndo({ line, index, kind, favAdded });
    window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndo(null), UNDO_MS);
  };
  const restore = () => {
    if (!undo) return;
    const now = $cart.get();
    if (!now.some((x) => lineKey(x) === lineKey(undo.line))) $cart.set([...now.slice(0, undo.index), undo.line, ...now.slice(undo.index)]);
    // Undoing "Save for later" also takes back the favourite it added.
    if (undo.favAdded && $favoriteIds.get().has(undo.line.id)) toggleFavorite({ id: undo.line.id, name: undo.line.name, brand: undo.line.brand, price: undo.line.unitPrice, image: undo.line.image, alt: undo.line.name, path: undo.line.path });
    window.clearTimeout(undoTimer.current);
    setUndo(null);
    haptic(6);
  };

  const toast =
    undo &&
    createPortal(
      <div class="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-3 lg:bottom-6" role="status">
        <div class="flex max-w-md animate-rise-in items-center gap-3 rounded-full bg-inverse-surface py-2 pr-2 pl-5 text-body-m text-inverse-on-surface shadow-[0_14px_30px_-12px_rgb(0_0_0/0.5)]">
          <span class="min-w-0 truncate">{t(undo.kind === 'saved' ? 'cart.movedToFavourites' : 'cart.removed', { name: l(undo.line.name) })}</span>
          <button type="button" data-ripple onClick={restore} class="state-layer press-morph h-10 shrink-0 rounded-full px-4 text-label-l font-medium tracking-[0.12em] text-inverse-primary uppercase">
            {t('cart.undo')}
          </button>
        </div>
      </div>,
      document.body,
    );

  if (lines.length === 0) {
    return (
      <>
        <section class="flex animate-rise-in flex-col items-center gap-4 rounded-[1.75rem] border border-outline-variant/60 px-6 py-12 text-center">
          <span class="grid size-16 place-items-center rounded-full bg-surface-container text-on-surface-variant">
            <SvgIcon name="shopping-bag-outline-rounded" class="size-8" />
          </span>
          <h1 class="font-display text-headline-m">{t('cart.empty')}</h1>
          <p class="max-w-md text-body-l text-on-surface-variant">{t('cart.emptyLead')}</p>
          <div class="flex flex-wrap justify-center gap-3 pt-2">
            <a href={href('/search/?tag=new')} data-ripple class="state-layer press-morph inline-flex h-12 items-center gap-2 rounded-full bg-inverse-surface px-6 text-label-l font-medium tracking-[0.16em] text-inverse-on-surface uppercase">
              {t('cart.shopNew')}
              <SvgIcon name="arrow-forward-rounded" class="size-5" />
            </a>
            {favourites > 0 && (
              <a href={href('/favorites/')} data-ripple class="state-layer press-morph inline-flex h-12 items-center gap-2 rounded-full border border-outline-variant px-6 text-label-l font-medium tracking-[0.16em] uppercase">
                <SvgIcon name="favorite-outline-rounded" class="size-5" />
                {t('cart.fromFavourites', { count: favourites })}
              </a>
            )}
          </div>
        </section>
        {toast}
      </>
    );
  }

  const delivery = countryDelivery(pageCountry());
  const freeOver = delivery?.freeOver;
  const left = freeOver === undefined ? Infinity : Math.max(0, freeOver - subtotal);
  const { off, short, offDelivery } = promoOn(promo, subtotal);
  const total = subtotal - off;
  const paidDelivery = left === 0 || (offDelivery && !short);
  const progress = freeOver === undefined ? 0 : Math.min(1, subtotal / freeOver);

  return (
    <div data-bag class="grid grid-cols-[minmax(0,1fr)] items-start gap-5 pt-5 lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-8">
      <section aria-labelledby="bag-title" class="flex min-w-0 flex-col gap-4">
        <header class="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-1">
          <h1 id="bag-title" class="animate-rise-in font-display text-display-s leading-none">
            {t('cart.title')}
          </h1>
          <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{t('cart.pieces', { count })}</span>
        </header>
        <ul class="flex flex-col gap-2.5">
          {lines.map((line, i) => {
            const key = lineKey(line);
            const name = l(line.name);
            const problem = lineProblem(line, stock);
            const stockLeft = variantStock(stock[line.id], line.color, line.size).left;
            const gone = problem?.key === 'cart.soldOut';
            return (
              <li key={key} class="@container animate-rise-in" style={{ animationDelay: `${i * 60}ms` }}>
                <article class={`group flex gap-4 rounded-2xl border bg-surface p-2.5 transition-[border-color,box-shadow] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:shadow-[0_14px_28px_-20px_rgb(0_0_0/0.45)] @[34rem]:p-3 ${problem ? 'border-error/50' : 'border-outline-variant/60 hover:border-outline'}`}>
                  <a href={href(line.path)} class="relative block size-24 shrink-0 overflow-hidden rounded-xl bg-surface-container @[34rem]:size-32" tabIndex={-1} aria-hidden="true">
                    <img src={line.image} alt="" width={128} height={128} class={`size-full object-cover transition-transform duration-700 ease-(--ease-effects) group-hover:scale-105 ${gone ? 'opacity-50 grayscale' : ''}`} />
                  </a>
                  <div class="flex min-w-0 flex-1 flex-col gap-1">
                    <div class="flex items-start justify-between gap-3">
                      <div class="flex min-w-0 flex-col gap-0.5">
                        <span class="truncate text-label-s tracking-[0.22em] text-on-surface-variant uppercase">{line.brand}</span>
                        <a href={href(line.path)} class="font-display text-title-l leading-tight decoration-outline-variant underline-offset-4 hover:underline">
                          {name}
                        </a>
                      </div>
                      <span class="shrink-0 font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{price(line.unitPrice * line.quantity)}</span>
                    </div>
                    <span class="text-body-m text-on-surface-variant">
                      {l(line.colorLabel)} · {sizeLabel(line.size)}
                      {line.quantity > 1 && <> · {t('order.each', { price: price(line.unitPrice) })}</>}
                    </span>
                    {line.was !== undefined && !gone && (
                      <p class="flex items-center gap-1.5 text-label-l font-medium text-on-surface-variant" role="status">
                        <SvgIcon name="sell-outline-rounded" class="size-5 shrink-0" />
                        {t('cart.repriced', { price: price(line.was) })}
                      </p>
                    )}
                    {problem && (
                      <p class="flex items-center gap-1.5 text-label-l font-medium text-error" role="status">
                        <SvgIcon name="error-outline-rounded" class="size-5 shrink-0" />
                        {t(problem.key, { count: problem.left })}
                      </p>
                    )}
                    <div class="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
                      <QuantityStepper
                        value={line.quantity}
                        max={gone ? line.quantity : Math.min(MAX_QUANTITY, stockLeft ?? MAX_QUANTITY)}
                        onChange={(n) => setQuantity(key, n)}
                        label={t('product.quantity')}
                        less={t('cart.decrease', { name })}
                        more={t('cart.increase', { name })}
                      />
                      <div class="flex items-center gap-1">
                        <button type="button" data-ripple class="state-layer press-morph inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-label-l text-on-surface-variant hover:text-on-surface" aria-label={t('cart.saveForLater', { name })} data-tooltip={t('cart.saveForLaterTip')} onClick={() => takeOut(line, 'saved')}>
                          <SvgIcon name={saved.has(line.id) ? 'favorite-rounded' : 'favorite-outline-rounded'} class="size-5" />
                          <span class="hidden @[30rem]:inline">{t('cart.saveShort')}</span>
                        </button>
                        <button type="button" data-ripple class="state-layer press-morph grid size-10 place-items-center rounded-full text-on-surface-variant hover:text-error" aria-label={t('cart.remove', { name })} data-tooltip={t('cart.removeShort')} onClick={() => takeOut(line, 'removed')}>
                          <SvgIcon name="delete-outline-rounded" class="size-5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      </section>

      <aside aria-labelledby="summary-title" class="lux-stats flex animate-rise-in flex-col gap-4 rounded-[1.75rem] p-5 text-on-night [animation-delay:120ms] sm:p-6 lg:sticky lg:top-28">
        <h2 id="summary-title" class="font-display text-headline-s">
          {t('cart.summary')}
        </h2>

        {freeOver !== undefined && (
          <div class="flex flex-col gap-2.5 rounded-2xl bg-white/8 p-4">
            <p class="flex items-center gap-2.5 text-body-m">
              <SvgIcon name={left === 0 ? 'check-circle-rounded' : 'local-shipping-outline-rounded'} class="size-5 shrink-0 text-(--chart-1)" />
              <span>{left === 0 ? t('cart.freeReached') : t('cart.freeAway', { amount: sum(left) })}</span>
            </p>
            <span class="h-1 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label={t('cart.freeProgress')}>
              <span class="lux-meter block h-full rounded-full bg-(--chart-1)" style={{ '--meter': progress }} />
            </span>
          </div>
        )}

        <dl class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2.5 text-body-l">
          <dt class="text-on-night/80">{t('order.subtotalItems', { count })}</dt>
          <dd class="text-right whitespace-nowrap tabular-nums">{sum(subtotal)}</dd>
          {off > 0 && (
            <>
              <dt class="animate-rise-in text-on-night/80">{t('promo.line', { code: promo!.code })}</dt>
              <dd class="animate-rise-in text-right whitespace-nowrap text-(--chart-1) tabular-nums">−{sum(off)}</dd>
            </>
          )}
          <dt class="text-on-night/80">{t('checkout.shippingCost')}</dt>
          <dd class="text-right">{!delivery ? t('cart.deliveryNone', { country: country(pageCountry()) }) : paidDelivery ? t('checkout.free') : t('cart.deliveryFrom', { amount: sum(delivery.from) })}</dd>
        </dl>

        <PromoCode i18n={i18n} subtotal={subtotal} />

        <div class="flex items-end justify-between gap-4 border-t border-white/15 pt-4">
          <span class="text-label-m tracking-[0.16em] text-on-night/65 uppercase">{t(off > 0 ? 'promo.after' : 'cart.subtotal')}</span>
          <span key={total} class="animate-fade-in font-display text-headline-l whitespace-nowrap lining-nums tabular-nums">{sum(total)}</span>
        </div>
        {sum(total) !== price(total) && <p class="text-label-m text-on-night/80">{t('payment.exact')}</p>}

        {blocked ? (
          <span ref={summaryButton} class="inline-flex h-14 items-center justify-center gap-2 rounded-full bg-white/10 px-6 text-label-l font-medium tracking-[0.16em] text-on-night/60 uppercase" aria-disabled="true">
            <SvgIcon name={online ? 'block-rounded' : 'wifi-off-rounded'} class="size-5" />
            {t('cart.checkout')}
          </span>
        ) : (
          <a ref={summaryButton as never} href={href('/checkout/')} data-ripple class="state-layer press-morph group inline-flex h-14 items-center justify-center gap-2 rounded-full bg-on-night px-6 text-label-l font-medium tracking-[0.16em] text-night uppercase">
            {t('cart.checkout')}
            <SvgIcon name="arrow-forward-rounded" class="size-5 transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-hover:translate-x-1" />
          </a>
        )}
        <p class="flex items-start gap-2.5 text-body-m text-on-night/75">
          <SvgIcon name={!online ? 'shopping-bag-outline-rounded' : blocked ? 'error-outline-rounded' : 'lock-outline-rounded'} class="mt-0.5 size-4 shrink-0" />
          {!online ? t('cart.offline') : closed ? t('cart.closed') : blocked ? blockedText(lines, stock, i18n) : t('cart.note')}
        </p>
      </aside>

      {createPortal(
        <div class="lux-buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-outline-variant/60 bg-surface/90 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur-xl lg:hidden" data-on={barOn || undefined} inert={!barOn} aria-hidden={!barOn}>
          <div class="mx-auto flex max-w-xl items-center gap-3">
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="text-label-m text-on-surface-variant">{t('cart.pieces', { count })}</span>
              <span class="font-display text-title-l tabular-nums">{sum(total)}</span>
            </span>
            {blocked ? (
              <span class="inline-flex h-12 items-center rounded-full bg-surface-container-highest px-5 text-label-l text-on-surface-variant">{t('cart.checkout')}</span>
            ) : (
              <a href={href('/checkout/')} data-ripple class="state-layer press-morph inline-flex h-12 items-center gap-2 rounded-full bg-inverse-surface px-5 text-label-l font-medium text-inverse-on-surface">
                {t('cart.checkout')}
                <SvgIcon name="arrow-forward-rounded" class="size-5" />
              </a>
            )}
          </div>
        </div>,
        document.body,
      )}
      {toast}
    </div>
  );
}
