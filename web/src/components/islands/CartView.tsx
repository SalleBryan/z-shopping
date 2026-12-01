import { useStore } from '@nanostores/preact';
import { $cart, $cartSubtotal, lineKey, MAX_QUANTITY, removeLine, setQuantity } from '@/stores/cart';
import { SvgIcon } from './SvgIcon';

export default function CartView({ currency, locale }: { currency: string; locale: string }) {
  const lines = useStore($cart);
  const subtotal = useStore($cartSubtotal);
  const fmt = (n: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);

  if (lines.length === 0) {
    return (
      <div class="flex flex-col items-start gap-6 rounded-xl bg-surface-container-low p-8">
        <p class="text-body-l text-on-surface-variant">Your cart is empty.</p>
        <a
          href="/shop/shoes/"
          data-ripple
          class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary"
        >
          Continue shopping
        </a>
      </div>
    );
  }

  return (
    <div class="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <ul class="flex flex-col gap-3">
        {lines.map((l) => {
          const key = lineKey(l);
          return (
            <li key={key} class="flex gap-4 rounded-xl bg-surface-container-low p-3">
              <img src={l.image} alt="" width={96} height={96} class="size-24 rounded-lg object-cover" />
              <div class="flex flex-1 flex-col gap-1">
                <a href={l.href} class="text-title-m font-medium hover:underline">
                  {l.name}
                </a>
                <span class="text-body-m text-on-surface-variant">
                  {l.brand} · {l.color} · Size {l.size}
                </span>
                <div class="mt-auto flex items-center justify-between gap-2">
                  <div class="flex items-center gap-1 rounded-full bg-surface-container-highest">
                    <button
                      type="button"
                      data-ripple
                      class="state-layer press-morph grid size-10 place-items-center"
                      aria-label={`Decrease quantity of ${l.name}`}
                      onClick={() => setQuantity(key, l.quantity - 1)}
                    >
                      <SvgIcon name="remove-rounded" class="size-5" />
                    </button>
                    <span class="w-6 text-center text-label-l" aria-label="Quantity">
                      {l.quantity}
                    </span>
                    <button
                      type="button"
                      data-ripple
                      class="state-layer press-morph grid size-10 place-items-center disabled:opacity-40"
                      aria-label={`Increase quantity of ${l.name}`}
                      disabled={l.quantity >= MAX_QUANTITY}
                      onClick={() => setQuantity(key, l.quantity + 1)}
                    >
                      <SvgIcon name="add-rounded" class="size-5" />
                    </button>
                  </div>
                  <span class="text-title-m">{fmt(l.unitPrice * l.quantity)}</span>
                  <button
                    type="button"
                    data-ripple
                    class="state-layer press-morph grid size-10 place-items-center text-on-surface-variant"
                    aria-label={`Remove ${l.name}`}
                    onClick={() => removeLine(key)}
                  >
                    <SvgIcon name="delete-outline-rounded" class="size-5" />
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <aside class="flex h-fit flex-col gap-4 rounded-xl bg-sand p-2 text-on-sand">
        <div class="inset-frame flex flex-col gap-4 p-6">
          <h2 class="font-display text-headline-s">Summary</h2>
          <div class="flex justify-between text-body-l">
            <span>Subtotal</span>
            <span>{fmt(subtotal)}</span>
          </div>
          <p class="text-body-m opacity-80">
            Shipping and final prices are confirmed at checkout.
          </p>
          <button
            type="button"
            disabled
            aria-disabled="true"
            class="press-morph h-14 bg-inverse-surface text-title-m font-medium text-inverse-on-surface opacity-60"
            title="Checkout arrives with the payments backend"
          >
            Checkout coming soon
          </button>
        </div>
      </aside>
    </div>
  );
}
