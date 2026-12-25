// Share a product: opens the picture of it with its price (ShareCard.tsx),
// which is loaded only then.
import { lazy, Suspense } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { createI18n } from '@/lib/i18n';
import { SvgIcon } from './SvgIcon';

const ShareCard = lazy(() => import('./ShareCard'));

export default function ShareButton({ locale, id, price, forShop = false }: { locale: string; id: string; price: number; forShop?: boolean }) {
  const i18n = createI18n(locale);
  const label = i18n.t(forShop ? 'products.share' : 'product.share');
  const [open, setOpen] = useState(false);
  const [color, setColor] = useState<string>();
  useEffect(() => {
    // The colour chosen beside the photos, or by looking through them.
    const follow = (e: Event) => {
      const { detail } = e as CustomEvent<{ productId: string; color: string }>;
      if (detail.productId === id) setColor(detail.color);
    };
    const names = ['z:color', 'z:gallery-color'];
    names.forEach((n) => window.addEventListener(n, follow));
    return () => names.forEach((n) => window.removeEventListener(n, follow));
  }, [id]);
  return (
    <>
      <button
        type="button"
        data-ripple
        aria-haspopup="dialog"
        aria-label={label}
        data-tooltip={forShop ? undefined : label}
        class={`state-layer press-morph shrink-0 rounded-full border border-outline-variant ${forShop ? 'inline-flex h-10 items-center gap-2 px-4 text-label-l font-medium whitespace-nowrap max-[23rem]:px-3' : 'grid size-12 place-items-center text-on-surface-variant transition-colors hover:text-on-surface'}`}
        onClick={() => setOpen(true)}
      >
        <SvgIcon name="ios-share-rounded" class={forShop ? 'size-4.5' : 'size-5'} />
        {forShop && <span class="max-[23rem]:sr-only">{label}</span>}
      </button>
      {open && (
        <Suspense fallback={null}>
          <ShareCard id={id} price={price} color={color} forShop={forShop} i18n={i18n} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
