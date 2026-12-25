import { describe, expect, it } from 'vitest';
import { aboutChanges, addressToCome, contactsOf, mapLink } from '@/lib/about';
import { createI18n } from '@/lib/i18n';
import type { ShopHours, Span } from '@/lib/shop';

const seller = { name: 'Z SARL', address: ['1 rue Haute', '75001 Paris'], phone: '+33 (0)1 00', whatsapp: '+237 6 00 00', email: 'a@example.test' };
const en = createI18n('en');

describe('reaching the shop', () => {
  it('offers only what it gave, a call first', () => {
    expect(contactsOf(seller).map((c) => c.href)).toEqual(['tel:+330100', 'https://wa.me/23760000', 'mailto:a@example.test']);
    expect(contactsOf({ email: 'a@example.test' }).map((c) => c.id)).toEqual(['mail']);
    expect(contactsOf(null)).toEqual([]);
  });
  it('sends customers to the registered address, or to the other one', () => {
    expect(addressToCome({ visits: 'welcome' }, seller)).toEqual(seller.address);
    expect(addressToCome({ visits: 'welcome', address: ['2 rue Basse'] }, seller)).toEqual(['2 rue Basse']);
    expect(addressToCome({ visits: 'online' }, seller)).toEqual([]);
    expect(addressToCome(null, null)).toEqual([]);
  });
  it('shows the way only when customers can come', () => {
    expect(mapLink({ visits: 'welcome', point: '4.05, 9.7' }, seller, 'Z')).toBe('https://www.google.com/maps/search/?api=1&query=4.05%2C%209.7');
    expect(mapLink({ visits: 'welcome' }, seller, 'Z')).toContain('Z%2C%201%20rue%20Haute%2C%2075001%20Paris');
    expect(mapLink({ visits: 'welcome' }, null, 'Z')).toBeUndefined();
    expect(mapLink({ visits: 'online', point: '4.05, 9.7' }, seller, 'Z')).toBeUndefined();
    expect(mapLink(undefined, seller, 'Z')).toBeUndefined();
  });
});

describe('what changes, in a few words', () => {
  const day: Span[] = [['09:00', '18:00']];
  const week = (...days: Span[][]): ShopHours => ({ days: [...days, ...Array.from({ length: 7 - days.length }, (): Span[] => [])] });
  it('names each day that is not as before', () => {
    expect(aboutChanges('shop.hours', week(day, day), week(day, [], day), en)).toEqual(['Tuesday: Closed', 'Wednesday: 09:00 – 18:00']);
    expect(aboutChanges('shop.hours', null, week(day), en)).toEqual(['Monday: 09:00 – 18:00']);
    expect(aboutChanges('shop.hours', week(day), null, en)).toEqual(['Nothing']);
    expect(aboutChanges('shop.hours', null, week(day), createI18n('fr'))).toEqual(['Lundi : 09:00 – 18:00']);
  });
  it('names each detail that is not as before', () => {
    expect(aboutChanges('shop.business', seller, { ...seller, phone: '+33 2', email: undefined }, en)).toEqual(['Phone: +33 2', 'No email']);
    expect(aboutChanges('shop.place', { visits: 'online' }, { visits: 'welcome', landmark: { en: 'By the bridge', fr: 'Près du pont' } }, en)).toEqual(['Customers can come', 'Landmark: By the bridge']);
  });
  it('leaves the other settings, and new details as a whole, to the page', () => {
    expect(aboutChanges('returns.days', 14, 30, en)).toBeUndefined();
    expect(aboutChanges('shop.business', null, seller, en)).toBeUndefined();
  });
});
