import { useStore } from '@nanostores/preact';
import { lazy, Suspense } from 'preact/compat';
import { useState } from 'preact/hooks';
import { alertChannels } from '@/lib/alerts';
import { createI18n } from '@/lib/i18n';
import { offSale } from '@/lib/inventory';
import { $alerts, alertFor } from '@/stores/alerts';
import { $favorites, type FavoriteItem } from '@/stores/favorites';
import { $closed } from '@/stores/offers';
import AlertsList from './AlertsList';
import FavoriteButton from './FavoriteButton';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { useStock } from './use-stock';

const AlertSheet = lazy(() => import('./AlertSheet'));

export default function FavoritesView({ locale }: { locale: string }) {
  const items = useStore($favorites);
  const alerts = useStore($alerts);
  const closed = useStore($closed);
  const i18n = createI18n(locale);
  const { t, l, price, href } = i18n;
  // Also brings the prices up to date.
  const [stock] = useStock({}, items.map((f) => f.id));
  const [asking, setAsking] = useState<FavoriteItem>();
  const tells = alertChannels().length > 0;

  return (
    <div class="flex flex-col gap-10">
      {items.length === 0 ? (
        <div class="flex flex-col items-start gap-6 rounded-xl bg-surface-container-low p-8">
          <p class="text-body-l text-on-surface-variant">{t('favorites.empty')}</p>
          <a href={href('/')} data-ripple class="state-layer press-morph inline-flex h-12 items-center bg-primary px-6 text-label-l font-medium text-on-primary">
            {t('favorites.browse')}
          </a>
        </div>
      ) : (
        <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((f) => {
            const listed = !!alertFor(alerts, f.id, 'price');
            const label = t(listed ? 'alert.price.listed' : 'alert.price.ask');
            return (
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
                <span class="absolute top-4 right-4 flex flex-col gap-2">
                  <FavoriteButton item={f} locale={locale} size="sm" />
                  {tells && !closed && !offSale(stock[f.id]) && (
                    <button
                      type="button"
                      data-ripple
                      aria-haspopup="dialog"
                      aria-label={`${label}, ${l(f.name)}`}
                      data-tooltip={label}
                      onClick={() => (setAsking(f), haptic(6))}
                      class={`state-layer press-morph grid size-10 shrink-0 place-items-center shadow-sm transition-colors duration-(--duration-effects) ${listed ? 'bg-brand text-on-night' : 'bg-surface-container-lowest/90 text-on-surface-variant'}`}
                    >
                      <SvgIcon key={String(listed)} name={listed ? 'notifications-active-rounded' : 'notifications-outline-rounded'} class="size-5 animate-pop-in" />
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {tells && <AlertsList i18n={i18n} />}
      {asking && (
        <Suspense fallback={null}>
          <AlertSheet kind="price" about={asking} i18n={i18n} onClose={() => setAsking(undefined)} />
        </Suspense>
      )}
    </div>
  );
}
