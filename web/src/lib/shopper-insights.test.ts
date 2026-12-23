import { describe, expect, it } from 'vitest';
import type { Order } from '@/lib/account';
import { shopperInsights } from '@/lib/shopper-insights';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const PIECES = {
  sneaker: { category: 'shoes', brand: 'amiri' },
  boot: { category: 'shoes', brand: 'timberland' },
  polo: { category: 'clothing', brand: 'z-shopping' },
  tote: { category: 'bags', brand: 'z-shopping' },
};

let n = 0;
function order(status: string, daysAgo: number, items: [keyof typeof PIECES, string, number, number][]): Order {
  const lines = items.map(([productId, size, quantity, euros]) => ({ productId, name: productId, size, color: 'black', quantity, unitPriceCents: euros * 100 }));
  const itemsCents = lines.reduce((s, l) => s + l.unitPriceCents * l.quantity, 0);
  return {
    orderId: `o${n++}`, status, createdAt: new Date(NOW - daysAgo * 86_400_000).toISOString(), items: lines,
    itemsCents, shippingCents: 0, totalCents: itemsCents, currency: 'EUR', shipping: { method: 'standard', address: {} as never },
  } as Order;
}

describe('shopperInsights', () => {
  it('says nothing about a fresh account but its starting tier', () => {
    const r = shopperInsights([], PIECES, NOW);
    expect(r.tier?.id).toBe('member');
    expect(r.insights).toEqual([]);
    expect(r.next).toEqual({ tier: expect.objectContaining({ id: 'insider' }), remainingCents: 50_000 });
  });

  it('ignores cancelled orders for tier and notes', () => {
    const r = shopperInsights([order('CANCELLED', 1, [['sneaker', '42', 3, 900]])], PIECES, NOW);
    expect(r.spentCents).toBe(0);
    expect(r.insights).toEqual([]);
  });

  it('reaches a tier by lifetime spend', () => {
    expect(shopperInsights([order('DELIVERED', 10, [['sneaker', '42', 1, 600]])], PIECES, NOW).tier?.id).toBe('insider');
  });

  it('does not count money that was given back', () => {
    const sent = order('DELIVERED', 10, [['sneaker', '42', 1, 600]]);
    sent.returns = [{ id: '1', status: 'REFUNDED', outcome: 'refund', items: [{ productId: 'sneaker', size: '42', color: 'black', quantity: 1, reason: 'too_big' }], sendBack: 'customer', refund: { cents: 60_000, amount: '600', currency: 'EUR' }, history: [] }];
    expect(shopperInsights([sent], PIECES, NOW)).toMatchObject({ spentCents: 0, tier: { id: 'member' } });
    // Nor are the pieces a sign of what they like.
    const three = order('DELIVERED', 10, [['sneaker', '42', 3, 600]]);
    expect(shopperInsights([three], PIECES, NOW).insights).not.toEqual([]);
    three.returns = [{ ...sent.returns[0]!, items: [{ ...sent.returns[0]!.items[0]!, quantity: 3 }] }];
    expect(shopperInsights([three], PIECES, NOW).insights).toEqual([]);
  });

  it('needs enough pieces before naming a category, brand or size', () => {
    const one = shopperInsights([order('DELIVERED', 5, [['sneaker', '42', 1, 690]])], PIECES, NOW);
    expect(one.insights).toEqual([]);
  });

  it('notes the leading category, brand and a size bought consistently', () => {
    const r = shopperInsights(
      [order('DELIVERED', 20, [['sneaker', '42', 1, 690]]), order('SHIPPED', 3, [['sneaker', '42', 1, 690], ['polo', 'M', 1, 55]])],
      PIECES,
      NOW,
    );
    expect(r.insights).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'category', id: 'shoes', pieces: 2 }),
        expect.objectContaining({ kind: 'brand', id: 'amiri', pieces: 2 }),
        expect.objectContaining({ kind: 'size', category: 'shoes', size: '42', share: 1 }),
      ]),
    );
    // One polo in M is not yet a pattern.
    expect(r.insights.find((i) => i.kind === 'size' && i.category === 'clothing')).toBeUndefined();
  });

  it('skips a size when purchases are split between sizes', () => {
    const r = shopperInsights([order('DELIVERED', 2, [['sneaker', '42', 1, 300], ['boot', '44', 1, 200]])], PIECES, NOW);
    expect(r.insights.find((i) => i.kind === 'size')).toBeUndefined();
  });

  it('lets recent purchases outweigh old ones', () => {
    const r = shopperInsights(
      [order('DELIVERED', 900, [['tote', 'one-size', 2, 400]]), order('DELIVERED', 2, [['polo', 'M', 2, 120]])],
      PIECES,
      NOW,
    );
    expect(r.insights.find((i) => i.kind === 'category')).toEqual(expect.objectContaining({ id: 'clothing' }));
  });
  it('says nothing about tiers when the shop has none, and still reads the style notes', () => {
    const r = shopperInsights([order('DELIVERED', 10, [['sneaker', '42', 2, 600]])], PIECES, NOW, undefined, []);
    expect(r.tier).toBeUndefined();
    expect(r.next).toBeUndefined();
    expect(r.insights.length).toBeGreaterThan(0);
  });
  it('notes a favourite brand only in a shop that sells several', () => {
    const orders = [order('DELIVERED', 10, [['polo', 'M', 2, 100]])];
    const brands = (pieces: typeof PIECES) => shopperInsights(orders, pieces, NOW).insights.filter((n) => n.kind === 'brand').length;
    expect(brands(PIECES)).toBe(1);
    expect(brands({ polo: PIECES.polo, tote: PIECES.tote } as typeof PIECES)).toBe(0);
  });
});
