import { persistentAtom } from '@nanostores/persistent';
import { computed } from 'nanostores';

export interface CartLine {
  id: string; // product id
  name: string;
  brand: string;
  color: string;
  size: string;
  quantity: number;
  /** Display price only. The order API recalculates every price on the server. */
  unitPrice: number;
  image: string;
  href: string;
}

export const MAX_QUANTITY = 10;

const lineKey = (l: Pick<CartLine, 'id' | 'color' | 'size'>) => `${l.id}|${l.color}|${l.size}`;

function isCartLine(value: unknown): value is CartLine {
  if (!value || typeof value !== 'object') return false;
  const l = value as Record<string, unknown>;
  return (
    typeof l.id === 'string' &&
    typeof l.name === 'string' &&
    typeof l.size === 'string' &&
    typeof l.color === 'string' &&
    Number.isInteger(l.quantity) &&
    typeof l.unitPrice === 'number'
  );
}

export const $cart = persistentAtom<CartLine[]>('z-shopping:cart', [], {
  encode: JSON.stringify,
  // Ignore anything in localStorage that is not a well-formed cart line.
  decode: (raw) => {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isCartLine) : [];
    } catch {
      return [];
    }
  },
});

export const $cartCount = computed($cart, (lines) => lines.reduce((n, l) => n + l.quantity, 0));
export const $cartSubtotal = computed($cart, (lines) =>
  lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0),
);

export function addToCart(line: Omit<CartLine, 'quantity'>, quantity = 1) {
  const lines = $cart.get();
  const key = lineKey(line);
  const existing = lines.find((l) => lineKey(l) === key);
  if (existing) {
    setQuantity(key, existing.quantity + quantity);
  } else {
    $cart.set([...lines, { ...line, quantity: Math.min(quantity, MAX_QUANTITY) }]);
  }
}

export function setQuantity(key: string, quantity: number) {
  const next = $cart
    .get()
    .map((l) => (lineKey(l) === key ? { ...l, quantity: Math.min(quantity, MAX_QUANTITY) } : l))
    .filter((l) => l.quantity > 0);
  $cart.set(next);
}

export function removeLine(key: string) {
  $cart.set($cart.get().filter((l) => lineKey(l) !== key));
}

export { lineKey };
