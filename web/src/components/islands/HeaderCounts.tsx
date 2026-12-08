import { useStore } from '@nanostores/preact';
import { createI18n } from '@/lib/i18n';
import { $cartCount } from '@/stores/cart';
import { $favoriteCount } from '@/stores/favorites';
import { $session } from '@/stores/session';
import { SvgIcon } from './SvgIcon';

/** The number of pieces in the bag, on the header's bag button; pops when it changes. */
export function CartBadge({ locale }: { locale: string }) {
  const count = useStore($cartCount);
  if (count === 0) return null;
  const { t } = createI18n(locale);
  return (
    <span
      key={count}
      class="grid h-[1.125rem] min-w-[1.125rem] animate-pop-in place-items-center rounded-full bg-brand px-1 text-[0.6875rem] leading-none font-semibold text-on-night ring-2 ring-surface"
      aria-label={t('common.items', { count })}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** A small count badge on the favourites button. */
export function FavoritesBadge({ locale }: { locale: string }) {
  const count = useStore($favoriteCount);
  if (count === 0) return null;
  const { t } = createI18n(locale);
  return (
    <span
      class="grid h-[1.125rem] min-w-[1.125rem] animate-pop-in place-items-center rounded-full bg-error px-1 text-[0.6875rem] leading-none font-semibold text-on-error ring-2 ring-surface"
      aria-label={`${t('nav.favorites')}: ${count}`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** The signed-in customer's photo or initial, or a person icon. */
export function AccountAvatar() {
  const session = useStore($session);
  if (session?.picture) return <img src={session.picture} alt="" class="size-8 rounded-full object-cover ring-1 ring-outline-variant" />;
  const initial = (session?.name || session?.email || '').trim().charAt(0).toUpperCase();
  return initial ? (
    <span class="grid size-8 place-items-center rounded-full bg-secondary-container font-display text-title-m leading-none text-on-secondary-container ring-1 ring-outline-variant">{initial}</span>
  ) : (
    <SvgIcon name="person-outline-rounded" />
  );
}
