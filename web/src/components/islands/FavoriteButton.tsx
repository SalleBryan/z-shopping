import { useStore } from '@nanostores/preact';
import { $favoriteIds, toggleFavorite, type FavoriteItem } from '@/stores/favorites';
import { SvgIcon } from './SvgIcon';

export default function FavoriteButton({ item, size = 'md' }: { item: FavoriteItem; size?: 'sm' | 'md' }) {
  const saved = useStore($favoriteIds).has(item.id);
  const box = size === 'sm' ? 'size-10' : 'size-12';

  return (
    <button
      type="button"
      data-ripple
      aria-pressed={saved}
      aria-label={saved ? `Remove ${item.name} from favourites` : `Save ${item.name} to favourites`}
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
