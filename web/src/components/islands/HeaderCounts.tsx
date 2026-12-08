import { useStore } from '@nanostores/preact';
import { createI18n } from '@/lib/i18n';
import { $cartCount } from '@/stores/cart';
import { $favoriteCount } from '@/stores/favorites';
import { $session } from '@/stores/session';
import { SvgIcon } from './SvgIcon';

/** The "2 items" text inside the header cart pill (after Idea/2). */
export function CartLabel({ locale }: { locale: string }) {
  const count = useStore($cartCount);
  const { t } = createI18n(locale);
  return <span>{count === 0 ? t('nav.cart') : t('common.items', { count })}</span>;
}

/** A small count badge on the favourites button. */
export function FavoritesBadge({ locale }: { locale: string }) {
  const count = useStore($favoriteCount);
  if (count === 0) return null;
  const { t } = createI18n(locale);
  return (
    <span
      class="grid h-5 min-w-5 place-items-center rounded-full bg-error px-1 text-label-m font-medium text-on-error"
      aria-label={`${t('nav.favorites')}: ${count}`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** The signed-in customer's initial, or a person icon. */
export function AccountAvatar() {
  const session = useStore($session);
  const initial = (session?.name || session?.email || '').trim().charAt(0).toUpperCase();
  return initial ? <span class="text-title-m font-medium">{initial}</span> : <SvgIcon name="person-outline-rounded" />;
}
