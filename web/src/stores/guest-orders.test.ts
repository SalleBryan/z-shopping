import { beforeEach, describe, expect, it } from 'vitest';
import { $guestOrders, forgetGuestOrder, guestKey, keepGuestOrder, keyIn, orderLink } from './guest-orders';

const id = (day: string) => `202612${day}T100000-7f3a9c21d4e5`;
const FULL = 'abcdefghijklmnopqrstuvwxyz01';
const LESS = 'abcdefghijklzzzzzzzzzzzzzzzz';

beforeEach(() => $guestOrders.set([]));

describe('orders without an account', () => {
  it('keeps them newest first', () => {
    keepGuestOrder({ orderId: id('01'), guest: { key: FULL } });
    keepGuestOrder({ orderId: id('09'), guest: { key: FULL } });
    keepGuestOrder({ orderId: id('05'), guest: { key: FULL } });
    expect($guestOrders.get().map((o) => o.id)).toEqual([id('09'), id('05'), id('01')]);
  });
  it('keeps nothing of an order that has an account, or that staff look at', () => {
    keepGuestOrder({ orderId: id('01') });
    keepGuestOrder({ orderId: id('01'), guest: {} });
    expect($guestOrders.get()).toEqual([]);
  });
  it('never gives up the full key for the one that opens less', () => {
    keepGuestOrder({ orderId: id('01'), guest: { key: FULL } });
    keepGuestOrder({ orderId: id('01'), guest: { key: LESS, found: true } });
    expect(guestKey(id('01'))).toBe(FULL);
  });
  it('takes the full key once its link is opened', () => {
    keepGuestOrder({ orderId: id('01'), guest: { key: LESS, found: true } });
    keepGuestOrder({ orderId: id('01'), guest: { key: FULL } });
    expect($guestOrders.get()).toEqual([{ id: id('01'), key: FULL }]);
  });
  it('forgets one', () => {
    keepGuestOrder({ orderId: id('01'), guest: { key: FULL } });
    forgetGuestOrder(id('01'));
    expect(guestKey(id('01'))).toBeUndefined();
  });
});

describe('the link of an order', () => {
  it('carries the key after the #, and is read again', () => {
    const url = new URL(orderLink({ orderId: id('01'), guest: { key: FULL } }, 'https://shop.example/', 'fr'));
    expect(url.pathname).toBe('/fr/account/order/');
    expect(url.search).not.toContain(FULL);
    expect(keyIn(url)).toEqual({ id: id('01'), key: FULL });
  });
  it('says that there is no account when the key is not known', () => {
    expect(orderLink({ orderId: id('01'), guest: {} }, 'https://shop.example', 'en')).toBe(`https://shop.example/en/account/order/?id=${id('01')}&guest=1`);
    expect(orderLink({ orderId: id('01') }, 'https://shop.example', 'en')).toBe(`https://shop.example/en/account/order/?id=${id('01')}`);
  });
  it.each(['', '#k=', '#k=short', `#k=${FULL}!`, `#x=${FULL}`])('reads no key from "%s"', (hash) => expect(keyIn({ search: `?id=${id('01')}`, hash })).toBeUndefined());
  it('reads no key without an order', () => expect(keyIn({ search: '?id=../admin', hash: `#k=${FULL}` })).toBeUndefined());
});
