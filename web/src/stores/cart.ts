import { persistentAtom } from '@nanostores/persistent';
import { computed } from 'nanostores';
import type { Localized } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { $offers, priceNow } from '@/stores/offers';

export interface CartLine {
  id: string; // product id
  name: Localized;
  brand: string;
  /** Colour id; colorLabel is what customers read. */
  color: string;
  colorLabel: Localized;
  /** Size id, as the order API expects it. */
  size: string;
  quantity: number;
  /** Display price only. The order API recalculates every price on the server. */
  unitPrice: number;
  /** What it cost when it was put in the bag, if the shop changed the price since. */
  was?: number;
  image: string;
  /** Path without the language, e.g. /products/x/. */
  path: string;
}

export const MAX_QUANTITY = shop.maxQuantityPerLine;

const lineKey = (l: Pick<CartLine, 'id' | 'color' | 'size'>) => `${l.id}|${l.color}|${l.size}`;

function isCartLine(value: unknown): value is CartLine {
  if (!value || typeof value !== 'object') return false;
  const l = value as Record<string, unknown>;
  return (
    typeof l.id === 'string' &&
    l.name !== undefined &&
    typeof l.size === 'string' &&
    typeof l.color === 'string' &&
    typeof l.path === 'string' &&
    Number.isInteger(l.quantity) &&
    typeof l.unitPrice === 'number'
  );
}

// v2: colour and size are ids, names are per language.
export const $cart = persistentAtom<CartLine[]>('shop:cart:v2', [], {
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
export const $cartSubtotal = computed($cart, (lines) => lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0));

/** A line at today's price, remembering the one it was put in the bag at. */
export function repriced({ was, ...line }: CartLine, now: number): CartLine {
  const first = was ?? line.unitPrice;
  return { ...line, unitPrice: now, ...(first === now ? {} : { was: first }) };
}
// The bag follows the shop's prices, so its total is the one the order will have.
$offers.listen((offers) => {
  const lines = $cart.get();
  const stale = (l: CartLine) => offers[l.id] !== undefined && offers[l.id]!.price !== l.unitPrice;
  if (lines.some(stale)) $cart.set(lines.map((l) => (stale(l) ? repriced(l, offers[l.id]!.price) : l)));
});

export function addToCart(line: Omit<CartLine, 'quantity'>, quantity = 1) {
  const lines = $cart.get();
  const key = lineKey(line);
  const existing = lines.find((l) => lineKey(l) === key);
  if (existing) {
    setQuantity(key, existing.quantity + quantity);
  } else {
    $cart.set([...lines, { ...line, unitPrice: priceNow(line.id, line.unitPrice), quantity: Math.min(quantity, MAX_QUANTITY) }]);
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

export const clearCart = () => $cart.set([]);

export { lineKey };
