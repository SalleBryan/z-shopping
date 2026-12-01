import { useStore } from '@nanostores/preact';
import { $cartCount } from '@/stores/cart';

export default function CartBadge() {
  const count = useStore($cartCount);
  if (count === 0) return null;
  return (
    <span
      class="grid h-5 min-w-5 place-items-center rounded-full bg-error px-1 text-label-m font-medium text-on-error"
      aria-label={`${count} item${count === 1 ? '' : 's'} in cart`}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}
