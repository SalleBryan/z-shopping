import { useStore } from '@nanostores/preact';
import { $cartCount } from '@/stores/cart';
import { $favoriteCount } from '@/stores/favorites';

/** The "2 items" text inside the header cart pill (after Idea/2). */
export function CartLabel() {
  const count = useStore($cartCount);
  return <span>{count === 0 ? 'Cart' : `${count} item${count === 1 ? '' : 's'}`}</span>;
}

/** A small count badge on the favourites button. */
export function FavoritesBadge() {
  const count = useStore($favoriteCount);
  if (count === 0) return null;
  return (
    <span
      class="grid h-5 min-w-5 place-items-center rounded-full bg-error px-1 text-label-m font-medium text-on-error"
      aria-label={`${count} favourite${count === 1 ? '' : 's'}`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}
