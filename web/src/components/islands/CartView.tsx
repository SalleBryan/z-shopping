import { useStore } from '@nanostores/preact';
import { useEffect, useState } from 'preact/hooks';
import { createI18n } from '@/lib/i18n';
import { fetchAvailability, variantStock, type Availability } from '@/lib/inventory';
import { $cart, $cartSubtotal, lineKey, MAX_QUANTITY, removeLine, setQuantity, type CartLine } from '@/stores/cart';
import { SvgIcon } from './SvgIcon';

/** Why a line cannot be ordered as it stands, if it cannot. */
export function lineProblem(line: CartLine, stock: Record<string, Availability>) {
  const s = variantStock(stock[line.id], line.color, line.size);
  if (s.state === 'out_of_stock') return { key: 'cart.soldOut' as const, left: 0 };
  if (s.left !== undefined && line.quantity > s.left) return { key: 'cart.onlyLeft' as const, left: s.left };
  return null;
}

/** The stock snapshot, refreshed from the API when live stock is on. */
export function useStock(snapshot: Record<string, Availability>, ids: string[]) {
  const [stock, setStock] = useState(snapshot);
  useEffect(() => {
    fetchAvailability(ids).then((live) => live && setStock((s) => ({ ...s, ...live })));
  }, [ids.join(',')]);
  return stock;
}

interface Props {
  locale: string;
  availability: Record<string, Availability>;
}

export default function CartView({ locale, availability }: Props) {
  const { t, l, price, href, size } = createI18n(locale);
  const lines = useStore($cart);
  const subtotal = useStore($cartSubtotal);
  const stock = useStock(availability, lines.map((x) => x.id));
  const blocked = lines.some((line) => lineProblem(line, stock));

  if (lines.length === 0) {
    return (
      <div class="flex flex-col items-start gap-6 rounded-xl bg-surface-container-low p-8">
        <p class="text-body-l text-on-surface-variant">{t('cart.empty')}</p>
        <a href={href('/')} data-ripple class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary">
          {t('common.keepShopping')}
        </a>
      </div>
    );
  }

  return (
    <div class="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <ul class="flex flex-col gap-3">
        {lines.map((line) => {
          const key = lineKey(line);
          const name = l(line.name);
          const problem = lineProblem(line, stock);
          const left = variantStock(stock[line.id], line.color, line.size).left;
          return (
            <li key={key} class="flex gap-4 rounded-xl bg-surface-container-low p-3">
              <img src={line.image} alt="" width={96} height={96} class={`size-24 rounded-lg object-cover ${problem?.key === 'cart.soldOut' ? 'opacity-50 grayscale' : ''}`} />
              <div class="flex flex-1 flex-col gap-1">
                <a href={href(line.path)} class="text-title-m font-medium hover:underline">
                  {name}
                </a>
                <span class="text-body-m text-on-surface-variant">
                  {line.brand} · {l(line.colorLabel)} · {t('cart.size', { size: size(line.size) })}
                </span>
                {problem && (
                  <p class="flex items-center gap-1.5 text-label-l font-medium text-error" role="status">
                    <SvgIcon name="error-outline-rounded" class="size-5" />
                    {t(problem.key, { count: problem.left })}
                  </p>
                )}
                <div class="mt-auto flex items-center justify-between gap-2 pt-1">
                  <div class="flex items-center gap-1 rounded-full bg-surface-container-highest">
                    <button
                      type="button"
                      data-ripple
                      class="state-layer press-morph grid size-10 place-items-center"
                      aria-label={t('cart.decrease', { name })}
                      onClick={() => setQuantity(key, line.quantity - 1)}
                    >
                      <SvgIcon name="remove-rounded" class="size-5" />
                    </button>
                    <span class="w-6 text-center text-label-l" aria-label={t('product.quantity')}>
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      data-ripple
                      class="state-layer press-morph grid size-10 place-items-center disabled:opacity-40"
                      aria-label={t('cart.increase', { name })}
                      disabled={line.quantity >= Math.min(MAX_QUANTITY, left ?? MAX_QUANTITY)}
                      onClick={() => setQuantity(key, line.quantity + 1)}
                    >
                      <SvgIcon name="add-rounded" class="size-5" />
                    </button>
                  </div>
                  <span class="text-title-m">{price(line.unitPrice * line.quantity)}</span>
                  <button
                    type="button"
                    data-ripple
                    class="state-layer press-morph grid size-10 place-items-center text-on-surface-variant"
                    aria-label={t('cart.remove', { name })}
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
          <h2 class="font-display text-headline-s">{t('cart.summary')}</h2>
          <div class="flex justify-between text-body-l">
            <span>{t('cart.subtotal')}</span>
            <span>{price(subtotal)}</span>
          </div>
          <p class="text-body-m opacity-80">{blocked ? t('cart.blocked') : t('cart.note')}</p>
          {blocked ? (
            <span class="grid h-14 place-items-center rounded-full bg-on-sand/12 text-title-m font-medium opacity-70" aria-disabled="true">
              {t('cart.checkout')}
            </span>
          ) : (
            <a
              href={href('/checkout/')}
              data-ripple
              class="state-layer press-morph inline-flex h-14 items-center justify-center gap-2 bg-inverse-surface text-title-m font-medium text-inverse-on-surface"
            >
              {t('cart.checkout')}
              <SvgIcon name="arrow-forward-rounded" />
            </a>
          )}
        </div>
      </aside>
    </div>
  );
}
