import { useStore } from '@nanostores/preact';
import { createI18n } from '@/lib/i18n';
import { $favoriteIds, toggleFavorite, type FavoriteItem } from '@/stores/favorites';
import { SvgIcon } from './SvgIcon';

interface Props {
  item: FavoriteItem;
  locale: string;
  size?: 'sm' | 'md';
}

export default function FavoriteButton({ item, locale, size = 'md' }: Props) {
  const saved = useStore($favoriteIds).has(item.id);
  const { t, l } = createI18n(locale);
  const box = size === 'sm' ? 'size-10' : 'size-12';

  return (
    <button
      type="button"
      data-ripple
      aria-pressed={saved}
      aria-label={t(saved ? 'product.unsave' : 'product.save', { name: l(item.name) })}
      onClick={() => {
        const now = toggleFavorite(item);
        if ('vibrate' in navigator) navigator.vibrate(now ? [8, 30, 8] : 8);
      }}
      class={`state-layer press-morph grid ${box} shrink-0 place-items-center bg-surface-container-lowest/90 shadow-sm transition-colors duration-(--duration-effects) ease-(--ease-effects) ${
        saved ? 'text-error' : 'text-on-surface-variant'
      }`}
    >
      <SvgIcon name={saved ? 'favorite-rounded' : 'favorite-outline-rounded'} class={size === 'sm' ? 'size-5' : 'size-6'} />
    </button>
  );
}
