import { useStore } from '@nanostores/preact';
import { createI18n } from '@/lib/i18n';
import { offSale } from '@/lib/inventory';
import { $favorites } from '@/stores/favorites';
import FavoriteButton from './FavoriteButton';
import { useStock } from './use-stock';

export default function FavoritesView({ locale }: { locale: string }) {
  const items = useStore($favorites);
  const { t, l, price, href } = createI18n(locale);
  // Also brings the prices up to date.
  const [stock] = useStock({}, items.map((f) => f.id));

  if (items.length === 0) {
    return (
      <div class="flex flex-col items-start gap-6 rounded-xl bg-surface-container-low p-8">
        <p class="text-body-l text-on-surface-variant">{t('favorites.empty')}</p>
        <a href={href('/')} data-ripple class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary">
          {t('favorites.browse')}
        </a>
      </div>
    );
  }

  return (
    <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((f) => (
        <li key={f.id} class="relative">
          <a href={href(f.path)} class="lift flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-2">
            <img src={f.image} alt={l(f.alt)} width={480} height={480} class="aspect-square w-full rounded-lg-inc object-cover" />
            <span class="@container px-2 pb-2">
              <span class="flex flex-col gap-1 @[15rem]:flex-row @[15rem]:items-start @[15rem]:justify-between @[15rem]:gap-2">
              <span class="flex min-w-0 flex-col">
                <span class="text-label-m tracking-wide text-on-surface-variant uppercase">{f.brand}</span>
                <span class="text-title-m font-medium">{l(f.name)}</span>
              </span>
              <span class="text-title-m whitespace-nowrap text-primary tabular-nums">{offSale(stock[f.id]) ? t('product.soldOut') : price(f.price)}</span>
              </span>
            </span>
          </a>
          <span class="absolute top-4 right-4">
            <FavoriteButton item={f} locale={locale} size="sm" />
          </span>
        </li>
      ))}
    </ul>
  );
}
