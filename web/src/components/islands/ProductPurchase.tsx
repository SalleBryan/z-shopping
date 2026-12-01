import { useEffect, useState } from 'preact/hooks';
import { addToCart, MAX_QUANTITY } from '@/stores/cart';
import { SvgIcon } from './SvgIcon';

interface Props {
  id: string;
  name: string;
  brand: string;
  price: number;
  priceLabel: string;
  colors: { name: string; hex: string }[];
  sizes: string[];
  image: string;
  /** Photo per colour, for colours that have their own photo. */
  colorImages?: Record<string, string>;
  href: string;
}

export default function ProductPurchase(props: Props) {
  const [color, setColor] = useState(props.colors[0]!.name);
  const [size, setSize] = useState(props.sizes.length === 1 ? props.sizes[0]! : '');
  const [added, setAdded] = useState(false);
  const [needSize, setNeedSize] = useState(false);
  const [quantity, setQuantity] = useState(1);

  // Picking a photo of a colour in the gallery selects that colour here.
  useEffect(() => {
    const onGallery = (e: Event) => {
      const { productId, color: picked } = (e as CustomEvent<{ productId: string; color: string }>).detail;
      if (productId === props.id && props.colors.some((c) => c.name === picked)) setColor(picked);
    };
    window.addEventListener('z:gallery-color', onGallery);
    return () => window.removeEventListener('z:gallery-color', onGallery);
  }, [props.id]);

  function pickColor(name: string) {
    setColor(name);
    // The gallery switches to this colour's photo, if it has one.
    window.dispatchEvent(new CustomEvent('z:color', { detail: { productId: props.id, color: name } }));
  }

  function add() {
    if (!size) {
      setNeedSize(true);
      return;
    }
    addToCart({
      id: props.id,
      name: props.name,
      brand: props.brand,
      color,
      size,
      unitPrice: props.price,
      image: props.colorImages?.[color] ?? props.image,
      href: props.href,
    }, quantity);
    setAdded(true);
    if ('vibrate' in navigator) navigator.vibrate([10, 40, 10]);
    window.setTimeout(() => setAdded(false), 1800);
  }

  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap gap-8">
        <fieldset class="flex flex-col gap-3">
          <legend class="mb-3 text-title-m font-medium">Colour</legend>
          <div class="flex flex-wrap gap-4">
            {props.colors.map((c) => (
              <label key={c.name} class="flex cursor-pointer flex-col items-center gap-1.5 text-label-m">
                <input
                  type="radio"
                  name="color"
                  value={c.name}
                  checked={color === c.name}
                  onChange={() => pickColor(c.name)}
                  class="peer sr-only"
                />
                {/* An SVG fill, not a style attribute, so the strict CSP allows it. */}
                <svg
                  viewBox="0 0 40 40"
                  aria-hidden="true"
                  class="size-10 overflow-hidden rounded-full border border-outline-variant outline-2 outline-offset-3 outline-transparent transition-[outline-color,border-radius] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) peer-checked:rounded-[14px] peer-checked:outline-primary peer-focus-visible:outline-secondary"
                >
                  <rect width="40" height="40" fill={c.hex} />
                </svg>
                {c.name}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset class="flex flex-col gap-3">
          <legend class="mb-3 text-title-m font-medium">Size</legend>
          <div class="flex flex-wrap gap-2" role="radiogroup">
            {props.sizes.map((s) => (
              <label key={s} class="cursor-pointer">
                <input
                  type="radio"
                  name="size"
                  value={s}
                  checked={size === s}
                  onChange={() => {
                    setSize(s);
                    setNeedSize(false);
                  }}
                  class="peer sr-only"
                />
                <span class="state-layer press-morph grid h-10 min-w-12 place-items-center px-4 text-label-l font-medium bg-surface-container-highest text-on-surface peer-checked:bg-inverse-surface peer-checked:text-inverse-on-surface peer-focus-visible:outline-3 peer-focus-visible:outline-secondary">
                  {s}
                </span>
              </label>
            ))}
          </div>
          {needSize && (
            <p class="text-body-m text-error" role="alert">
              Choose a size first.
            </p>
          )}
        </fieldset>
      </div>

      {/* Price bar (Idea/1) with the quantity stepper and cart button (Idea/2). */}
      <div class="flex flex-col gap-3 rounded-xl bg-inverse-surface p-3 text-inverse-on-surface sm:flex-row sm:items-center sm:justify-between sm:pl-6">
        <span class="px-3 pt-1 font-display text-headline-l sm:p-0">{props.priceLabel}</span>
        <div class="flex items-center gap-2">
          <div class="flex h-14 shrink-0 items-center rounded-full bg-inverse-on-surface/12" role="group" aria-label="Quantity">
            <button
              type="button"
              data-ripple
              aria-label="Decrease quantity"
              disabled={quantity <= 1}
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
              aria-label="Increase quantity"
              disabled={quantity >= MAX_QUANTITY}
              onClick={() => setQuantity((q) => Math.min(MAX_QUANTITY, q + 1))}
              class="state-layer press-morph grid size-12 place-items-center disabled:opacity-40"
            >
              <SvgIcon name="add-rounded" class="size-5" />
            </button>
          </div>
          <button
            type="button"
            data-ripple
            onClick={add}
            class="state-layer press-morph inline-flex h-14 flex-1 items-center justify-center gap-2 bg-inverse-primary px-6 text-title-m font-medium whitespace-nowrap text-on-primary-container sm:flex-none"
          >
            <SvgIcon name={added ? 'check-rounded' : 'local-mall-outline-rounded'} />
            {added ? 'Added' : 'Add to cart'}
          </button>
        </div>
      </div>
      <p class="sr-only" aria-live="polite">
        {added ? `${props.name} added to your cart` : ''}
      </p>
    </div>
  );
}
