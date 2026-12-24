import { describe, expect, it } from 'vitest';
import { orderViews } from '@/lib/admin';
import { returnSteps } from '@/lib/returns';
import { orderStatuses } from '@/lib/site-data';
import { photosOf, sceneOf, sceneOfReturn } from './parcel-scene';

const facts = { shirt: { image: 'shirt.webp', colorImages: { red: 'shirt-red.webp' } }, bag: { image: 'bag.webp', colorImages: {} } } as never;

describe('the picture of an order', () => {
  it('every status that goes forward has one, and only a cancelled order is off', () => {
    for (const s of orderStatuses) expect(sceneOf({ status: s.id }) === 'off').toBe(s.step < 0);
  });
  it('is the same for an order paid now or on delivery', () => expect(sceneOf({ status: 'PAID' })).toBe(sceneOf({ status: 'CONFIRMED' })));
  it('every list has one for when it is empty', () => {
    for (const v of orderViews) expect(v.returns || sceneOf({ status: v.statuses[0]! }) !== 'off').toBeTruthy();
  });
  it('a return comes back only once it is accepted', () => {
    for (const s of returnSteps) expect(sceneOfReturn({ status: s.id } as never) === 'back').toBe(s.id === 'ACCEPTED');
  });
});

describe('the pieces in it', () => {
  it('shows each photo once, in the colour that was bought', () =>
    expect(photosOf([{ productId: 'shirt', color: 'red' }, { productId: 'shirt', color: 'red' }, { productId: 'bag', color: 'blue' }], facts)).toEqual(['shirt-red.webp', 'bag.webp']));
  it('leaves out a product that is no longer sold', () => expect(photosOf([{ productId: 'gone', color: 'red' }], facts)).toEqual([]));
});
