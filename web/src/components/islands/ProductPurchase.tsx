import { useState } from 'preact/hooks';
import { addToCart } from '@/stores/cart';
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
  href: string;
}

export default function ProductPurchase(props: Props) {
  const [color, setColor] = useState(props.colors[0]!.name);
  const [size, setSize] = useState(props.sizes.length === 1 ? props.sizes[0]! : '');
  const [added, setAdded] = useState(false);
  const [needSize, setNeedSize] = useState(false);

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
      image: props.image,
      href: props.href,
    });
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
                  onChange={() => setColor(c.name)}
                  class="peer sr-only"
                />
                {/* An SVG fill, not a style attribute, so the strict CSP allows it. */}
                <svg
                  viewBox="0 0 36 36"
                  aria-hidden="true"
                  class="size-9 overflow-hidden rounded-full border border-outline-variant ring-offset-2 ring-offset-surface-container-low transition-[box-shadow,border-radius] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) peer-checked:rounded-md peer-checked:ring-2 peer-checked:ring-primary peer-focus-visible:ring-2 peer-focus-visible:ring-secondary"
                >
                  <rect width="36" height="36" fill={c.hex} />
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

      {/* Price bar, after the dark "Buy now" strip in the inspiration, in the brand palette. */}
      <div class="flex items-center justify-between gap-4 rounded-xl bg-inverse-surface p-4 pl-6 text-inverse-on-surface">
        <span class="font-display text-headline-l">{props.priceLabel}</span>
        <button
          type="button"
          data-ripple
          onClick={add}
          class="state-layer press-morph inline-flex h-14 items-center gap-2 bg-inverse-primary px-6 text-title-m font-medium text-on-primary-container"
        >
          <SvgIcon name={added ? 'check-rounded' : 'local-mall-outline-rounded'} />
          {added ? 'Added' : 'Add to cart'}
        </button>
      </div>
      <p class="sr-only" aria-live="polite">
        {added ? `${props.name} added to your cart` : ''}
      </p>
    </div>
  );
}
