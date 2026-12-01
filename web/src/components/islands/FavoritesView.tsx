import { useStore } from '@nanostores/preact';
import { $favorites } from '@/stores/favorites';
import FavoriteButton from './FavoriteButton';

export default function FavoritesView({ currency, locale }: { currency: string; locale: string }) {
  const items = useStore($favorites);
  const fmt = (n: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);

  if (items.length === 0) {
    return (
      <div class="flex flex-col items-start gap-6 rounded-xl bg-surface-container-low p-8">
        <p class="text-body-l text-on-surface-variant">
          Nothing saved yet. Tap the heart on any product to keep it here.
        </p>
        <a
          href="/shop/shoes/"
          data-ripple
          class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary"
        >
          Browse shoes
        </a>
      </div>
    );
  }

  return (
    <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((f) => (
        <li key={f.id} class="relative">
          <a href={f.href} class="lift flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-2">
            <img src={f.image} alt={f.alt} width={480} height={480} class="aspect-square w-full rounded-lg-inc object-cover" />
            <span class="flex items-start justify-between gap-2 px-2 pb-2">
              <span class="flex flex-col">
                <span class="text-label-m tracking-wide text-on-surface-variant uppercase">{f.brand}</span>
                <span class="text-title-m font-medium">{f.name}</span>
              </span>
              <span class="text-title-m text-primary">{fmt(f.price)}</span>
            </span>
          </a>
          <span class="absolute top-4 right-4">
            <FavoriteButton item={f} size="sm" />
          </span>
        </li>
      ))}
    </ul>
  );
}
