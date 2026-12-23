import { describe, expect, it } from 'vitest';
import { allGone, isSoldOut, variantStock } from '@/lib/inventory';
import { shop } from '@/lib/shop';

describe('stock', () => {
  const left = { 'black|M': shop.lowStockThreshold, 'black|S': 0, 'red|M': shop.lowStockThreshold + 1 };
  it('says how much is left only when it is little', () => {
    expect(variantStock(left, 'black', 'M')).toEqual({ state: 'low_stock', left: shop.lowStockThreshold });
    expect(variantStock(left, 'black', 'S').state).toBe('out_of_stock');
    expect(variantStock(left, 'red', 'M').state).toBe('in_stock');
  });
  it('treats what is not counted as available', () => {
    expect(variantStock(left, 'red', 'S').state).toBe('in_stock');
    expect(variantStock(undefined, 'red', 'S').state).toBe('in_stock');
  });
  it('is sold out only when every colour and size is counted and gone', () => {
    const gone = { 'black|M': 0, 'black|S': 0 };
    expect(isSoldOut(gone, ['black'], ['S', 'M'])).toBe(true);
    expect(allGone(gone, 2)).toBe(true);
    expect(allGone(gone, 4)).toBe(false);
    expect(allGone({ ...gone, 'black|M': 1 }, 2)).toBe(false);
    expect(allGone(undefined, 2)).toBe(false);
    expect(allGone({}, 2)).toBe(false);
  });
});
