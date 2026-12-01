import { useEffect, useState } from 'preact/hooks';
import { createI18n, type Localized } from '@/lib/i18n';
import { fetchAvailability, isSoldOut, variantStock, type Availability } from '@/lib/inventory';
import { addToCart, MAX_QUANTITY } from '@/stores/cart';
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
  const [quantity, setQuantity] = useState(1);

  useEffect(() => {
    fetchAvailability([props.id]).then((live) => live?.[props.id] && setStock(live[props.id]));
  }, [props.id]);

  // Picking a photo of a colour in the gallery selects that colour here.
  useEffect(() => {
    const onGallery = (e: Event) => {
      const { productId, color: picked } = (e as CustomEvent<{ productId: string; color: string }>).detail;
      if (productId === props.id && props.colors.some((c) => c.id === picked)) setColor(picked);
    };
    window.addEventListener('z:gallery-color', onGallery);
    return () => window.removeEventListener('z:gallery-color', onGallery);
  }, [props.id]);

  const soldOut = isSoldOut(stock, props.colors.map((c) => c.id), props.sizes);
  const chosen = size ? variantStock(stock, color, size) : undefined;
  const limit = Math.min(MAX_QUANTITY, chosen?.left ?? MAX_QUANTITY);
  const unavailable = soldOut || chosen?.state === 'out_of_stock';

  // A sold-out size cannot stay selected when the colour changes.
  useEffect(() => {
    if (size && variantStock(stock, color, size).state === 'out_of_stock' && props.sizes.length > 1) setSize('');
    setQuantity((q) => Math.max(1, Math.min(q, limit)));
  }, [color, stock]);

  function pickColor(id: string) {
    setColor(id);
    // The gallery switches to this colour's photo, if it has one.
    window.dispatchEvent(new CustomEvent('z:color', { detail: { productId: props.id, color: id } }));
  }

  function add() {
    if (!size) {
      setNeedSize(true);
      return;
    }
    if (unavailable) return;
    const colour = props.colors.find((c) => c.id === color)!;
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
    if ('vibrate' in navigator) navigator.vibrate([10, 40, 10]);
    window.setTimeout(() => setAdded(false), 1800);
  }

  return (
    <div class="flex flex-col gap-6">
      {soldOut && (
        <p class="flex items-start gap-3 rounded-lg bg-surface-container-highest/80 p-4 text-body-m">
          <SvgIcon name="info-outline-rounded" class="size-5 shrink-0" />
          {t('product.soldOutNote')}
        </p>
      )}
      <div class="flex flex-wrap gap-8">
        <fieldset class="flex flex-col gap-3">
          <legend class="mb-3 text-title-m font-medium">{t('product.colour')}</legend>
          <div class="flex flex-wrap gap-4">
            {props.colors.map((c) => (
              <label key={c.id} class="flex cursor-pointer flex-col items-center gap-1.5 text-label-m">
                <input type="radio" name="color" value={c.id} checked={color === c.id} onChange={() => pickColor(c.id)} class="peer sr-only" />
                {/* An SVG fill, not a style attribute, so the strict CSP allows it. */}
                <svg
                  viewBox="0 0 40 40"
                  aria-hidden="true"
                  class="size-10 overflow-hidden rounded-full border border-outline-variant outline-2 outline-offset-3 outline-transparent transition-[outline-color,border-radius] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) peer-checked:rounded-[14px] peer-checked:outline-primary peer-focus-visible:outline-secondary"
                >
                  <rect width="40" height="40" fill={c.hex} />
                </svg>
                {l(c.label)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset class="flex flex-col gap-3">
          <legend class="mb-3 text-title-m font-medium">{t('product.size')}</legend>
          <div class="flex flex-wrap gap-2">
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
                    }}
                    class="peer sr-only"
                  />
                  <span class="state-layer press-morph grid h-10 min-w-12 place-items-center bg-surface-container-highest px-4 text-label-l font-medium text-on-surface peer-checked:bg-inverse-surface peer-checked:text-inverse-on-surface peer-focus-visible:outline-3 peer-focus-visible:outline-secondary peer-disabled:bg-transparent peer-disabled:text-on-surface-variant/60 peer-disabled:line-through peer-disabled:outline-1 peer-disabled:outline-dashed peer-disabled:outline-outline-variant">
                    {label}
                  </span>
                </label>
              );
            })}
          </div>
          {needSize && (
            <p class="text-body-m text-error" role="alert">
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
      </div>

      {/* Price bar (Idea/1) with the quantity stepper and cart button (Idea/2). */}
      <div class="flex flex-col gap-3 rounded-xl bg-inverse-surface p-3 text-inverse-on-surface sm:flex-row sm:items-center sm:justify-between sm:pl-6">
        <span class="px-3 pt-1 font-display text-headline-l sm:p-0">{price(props.price)}</span>
        <div class="flex items-center gap-2">
          <div class="flex h-14 shrink-0 items-center rounded-full bg-inverse-on-surface/12" role="group" aria-label={t('product.quantity')}>
            <button
              type="button"
              data-ripple
              aria-label={t('product.decrease')}
              disabled={quantity <= 1 || unavailable}
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              class="state-layer press-morph grid size-12 place-items-center disabled:opacity-40"
            >
              <SvgIcon name="remove-rounded" class="size-5" />
            </button>
            <output class="w-6 text-center text-title-m" aria-live="polite">
              {quantity}
            </output>
            <button
              type="button"
              data-ripple
              aria-label={t('product.increase')}
              disabled={quantity >= limit || unavailable}
              onClick={() => setQuantity((q) => Math.min(limit, q + 1))}
              class="state-layer press-morph grid size-12 place-items-center disabled:opacity-40"
            >
              <SvgIcon name="add-rounded" class="size-5" />
            </button>
          </div>
          <button
            type="button"
            data-ripple
            onClick={add}
            disabled={unavailable}
            class="state-layer press-morph inline-flex h-14 flex-1 items-center justify-center gap-2 bg-inverse-primary px-6 text-title-m font-medium whitespace-nowrap text-on-primary-container disabled:bg-inverse-on-surface/12 disabled:text-inverse-on-surface/60 sm:flex-none"
          >
            <SvgIcon name={unavailable ? 'block-rounded' : added ? 'check-rounded' : 'local-mall-outline-rounded'} />
            {unavailable ? t('product.soldOut') : added ? t('product.added') : t('product.addToCart')}
          </button>
        </div>
      </div>
      <p class="sr-only" aria-live="polite">
        {added ? t('product.addedAnnouncement', { name: l(props.name) }) : ''}
      </p>
    </div>
  );
}
