// Choosing and buying a piece: colour (named as you pick it), size with stock
// shown on each chip, quantity and a full-width "Add to bag". On phones a slim
// bar with the same button stays at the bottom while the main one is out of
// view; it lives in a portal so no animated ancestor can trap it.
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createI18n, type Localized } from '@/lib/i18n';
import { fetchAvailability, isSoldOut, variantStock, type Availability } from '@/lib/inventory';
import { addToCart, MAX_QUANTITY } from '@/stores/cart';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';

interface Props {
  id: string;
  locale: string;
  name: Localized;
  brand: string;
  price: number;
  colors: { id: string; label: Localized; hex: string }[];
  sizes: string[];
  sizeLabels: Record<string, string>;
  /** Build-time stock snapshot; refreshed from the API when live stock is on. */
  availability?: Availability;
  image: string;
  /** Photo per colour id, for colours that have their own photo. */
  colorImages?: Record<string, string>;
  path: string;
}

export default function ProductPurchase(props: Props) {
  const { t, l, price } = createI18n(props.locale);
  const [stock, setStock] = useState(props.availability);
  const [color, setColor] = useState(props.colors[0]!.id);
  const [size, setSize] = useState(props.sizes.length === 1 ? props.sizes[0]! : '');
  const [added, setAdded] = useState(false);
  const [needSize, setNeedSize] = useState(false);
  const [shake, setShake] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [barOn, setBarOn] = useState(false);
  const mainButton = useRef<HTMLButtonElement>(null);
  const sizes = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    fetchAvailability([props.id]).then((live) => live?.[props.id] && setStock(live[props.id]));
  }, [props.id]);

  // Landing on a colour's photo in the gallery selects that colour here.
  useEffect(() => {
    const onGallery = (e: Event) => {
      const { productId, color: picked } = (e as CustomEvent<{ productId: string; color: string }>).detail;
      if (productId === props.id && props.colors.some((c) => c.id === picked)) setColor(picked);
    };
    window.addEventListener('z:gallery-color', onGallery);
    return () => window.removeEventListener('z:gallery-color', onGallery);
  }, [props.id]);

  // The phone bar shows while the main button is off screen.
  useEffect(() => {
    const el = mainButton.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setBarOn(!e!.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const soldOut = isSoldOut(stock, props.colors.map((c) => c.id), props.sizes);
  const chosen = size ? variantStock(stock, color, size) : undefined;
  const limit = Math.min(MAX_QUANTITY, chosen?.left ?? MAX_QUANTITY);
  const unavailable = soldOut || chosen?.state === 'out_of_stock';
  const colour = props.colors.find((c) => c.id === color)!;

  // A sold-out size cannot stay selected when the colour changes.
  useEffect(() => {
    if (size && variantStock(stock, color, size).state === 'out_of_stock' && props.sizes.length > 1) setSize('');
    setQuantity((q) => Math.max(1, Math.min(q, limit)));
  }, [color, stock]);

  function pickColor(id: string) {
    setColor(id);
    haptic(6);
    // The gallery moves to this colour's photo, if it has one.
    window.dispatchEvent(new CustomEvent('z:color', { detail: { productId: props.id, color: id } }));
  }

  function add(fromBar = false) {
    if (!size) {
      setNeedSize(true);
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
      if (fromBar) sizes.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (unavailable) return;
    addToCart(
      {
        id: props.id,
        name: props.name,
        brand: props.brand,
        color,
        colorLabel: colour.label,
        size,
        unitPrice: props.price,
        image: props.colorImages?.[color] ?? props.image,
        path: props.path,
      },
      quantity,
    );
    setAdded(true);
    haptic([10, 40, 10]);
    window.setTimeout(() => setAdded(false), 1800);
  }

  const buttonIcon = unavailable ? 'block-rounded' : added ? 'check-rounded' : 'local-mall-outline-rounded';
  const buttonLabel = unavailable ? t('product.soldOut') : added ? t('product.added') : t('product.addToCart');

  return (
    <div class="flex flex-col gap-6 lg:gap-5">

      <fieldset class="flex flex-col gap-3">
        <legend class="mb-3 flex items-baseline gap-2">
          <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{t('product.colour')}</span>
          <span key={color} class="animate-fade-in text-title-m">{l(colour.label)}</span>
        </legend>
        <div class="flex flex-wrap gap-3">
          {props.colors.map((c) => (
            <label key={c.id} class="cursor-pointer" data-tooltip={l(c.label)}>
              <input type="radio" name="color" value={c.id} checked={color === c.id} onChange={() => pickColor(c.id)} class="peer sr-only" aria-label={l(c.label)} />
              {/* An SVG fill, not a style attribute, so the strict CSP allows it. */}
              <svg
                viewBox="0 0 40 40"
                aria-hidden="true"
                class="block size-10 overflow-hidden rounded-full border border-outline-variant outline-1 outline-offset-3 outline-transparent transition-[outline-color,border-radius,scale] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:scale-105 peer-checked:rounded-[14px] peer-checked:outline-on-surface peer-focus-visible:outline-2 peer-focus-visible:outline-secondary"
              >
                <rect width="40" height="40" fill={c.hex} />
              </svg>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset ref={sizes} class="flex flex-col gap-3">
        <legend class="mb-3 flex items-baseline gap-2">
          <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{t('product.size')}</span>
          {size && <span key={size} class="animate-fade-in text-title-m">{props.sizeLabels[size] ?? size}</span>}
        </legend>
        <div key={shake} class={`flex flex-wrap gap-2 ${shake ? 'animate-field-shake' : ''}`}>
          {props.sizes.map((s) => {
            const out = variantStock(stock, color, s).state === 'out_of_stock';
            const label = props.sizeLabels[s] ?? s;
            return (
              <label key={s} class={out ? 'cursor-not-allowed' : 'cursor-pointer'}>
                <input
                  type="radio"
                  name="size"
                  value={s}
                  checked={size === s}
                  disabled={out}
                  aria-label={out ? t('product.sizeSoldOut', { size: label }) : label}
                  onChange={() => {
                    setSize(s);
                    setNeedSize(false);
                    haptic(6);
                  }}
                  class="peer sr-only"
                />
                <span class="state-layer press-morph grid h-11 min-w-13 place-items-center rounded-full border border-outline-variant px-4 text-label-l font-medium text-on-surface transition-[background-color,color,border-color] duration-(--duration-effects) ease-(--ease-effects) hover:border-outline peer-checked:border-inverse-surface peer-checked:bg-inverse-surface peer-checked:text-inverse-on-surface peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary peer-disabled:border-dashed peer-disabled:text-on-surface-variant/55 peer-disabled:line-through">
                  {label}
                </span>
              </label>
            );
          })}
        </div>
        {needSize && (
          <p class="flex items-center gap-2 text-body-m text-error" role="alert">
            <SvgIcon name="error-outline-rounded" class="size-5" />
            {t('product.chooseSize')}
          </p>
        )}
        {chosen?.state === 'low_stock' && (
          <p class="flex items-center gap-2 text-label-l font-medium text-tertiary">
            <SvgIcon name="schedule-outline-rounded" class="size-5" />
            {t('product.onlyLeft', { count: chosen.left! })}
          </p>
        )}
      </fieldset>

      <div class="flex items-center gap-2">
        <div class="flex h-14 shrink-0 items-center rounded-full border border-outline-variant" role="group" aria-label={t('product.quantity')}>
          <button type="button" data-ripple aria-label={t('product.decrease')} disabled={quantity <= 1 || unavailable} onClick={() => setQuantity((q) => Math.max(1, q - 1))} class="state-layer press-morph grid size-12 place-items-center rounded-full disabled:opacity-40">
            <SvgIcon name="remove-rounded" class="size-5" />
          </button>
          <output class="w-6 text-center text-title-m tabular-nums" aria-live="polite">
            {quantity}
          </output>
          <button type="button" data-ripple aria-label={t('product.increase')} disabled={quantity >= limit || unavailable} onClick={() => setQuantity((q) => Math.min(limit, q + 1))} class="state-layer press-morph grid size-12 place-items-center rounded-full disabled:opacity-40">
            <SvgIcon name="add-rounded" class="size-5" />
          </button>
        </div>
        <button
          ref={mainButton}
          type="button"
          data-ripple
          onClick={() => add()}
          disabled={unavailable}
          class="state-layer press-morph inline-flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-inverse-surface px-6 text-label-l font-medium tracking-[0.16em] text-inverse-on-surface uppercase transition-[background-color] duration-(--duration-effects) disabled:bg-surface-container-highest disabled:text-on-surface-variant data-[done]:bg-tertiary data-[done]:text-on-tertiary"
          data-done={added || undefined}
        >
          <SvgIcon key={buttonIcon} name={buttonIcon} class="size-5 shrink-0 animate-pop-in" />
          <span class="truncate">{buttonLabel}</span>
        </button>
      </div>
      {/* Under the button: the main task stays in view, the note explains it. */}
      {soldOut && (
        <p class="flex items-start gap-3 rounded-2xl border border-outline-variant/70 p-4 text-body-m">
          <SvgIcon name="info-outline-rounded" class="size-5 shrink-0" />
          {t('product.soldOutNote')}
        </p>
      )}
      <p class="sr-only" aria-live="polite">
        {added ? t('product.addedAnnouncement', { name: l(props.name) }) : ''}
      </p>

      {typeof document !== 'undefined' &&
        createPortal(
          <div
            class="lux-buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-outline-variant/60 bg-surface/90 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur-xl lg:hidden"
            data-on={barOn || undefined}
            inert={!barOn}
            aria-hidden={!barOn}
          >
            <div class="mx-auto flex max-w-xl items-center gap-3">
              <img src={props.colorImages?.[color] ?? props.image} alt="" width={44} height={44} class="size-11 shrink-0 rounded-full object-cover" />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-label-l font-medium">{l(props.name)}</span>
                <span class="truncate text-label-m text-on-surface-variant">
                  {[l(colour.label), size ? (props.sizeLabels[size] ?? size) : t('product.pickSize')].join(' · ')} · <span class="tabular-nums">{price(props.price)}</span>
                </span>
              </span>
              <button
                type="button"
                data-ripple
                onClick={() => add(true)}
                disabled={unavailable}
                class="state-layer press-morph inline-flex h-12 shrink-0 items-center gap-2 rounded-full bg-inverse-surface px-5 text-label-l font-medium text-inverse-on-surface disabled:bg-surface-container-highest disabled:text-on-surface-variant data-[done]:bg-tertiary data-[done]:text-on-tertiary"
                data-done={added || undefined}
              >
                <SvgIcon key={buttonIcon} name={buttonIcon} class="size-5 animate-pop-in" />
                {unavailable ? t('product.soldOut') : added ? t('product.added') : t('product.addShort')}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
