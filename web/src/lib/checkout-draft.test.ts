import { describe, expect, it } from 'vitest';
import { draftFor, readDraft, type CheckoutDraft } from '@/lib/checkout-draft';
import { whose } from '@/lib/fresh-page';

const draft: CheckoutDraft = { locale: 'en', step: 'method', address: { name: 'Camille Test', country: 'FR', city: 'Paris' }, editing: true, saveAddress: true, method: 'standard', payBy: '', payFirst: '' };

describe('a checkout draft', () => {
  it('is read back as it was kept', () => {
    expect(readDraft(JSON.stringify(draft))).toEqual(draft);
    expect(readDraft(JSON.stringify({ ...draft, of: 'a@example.com', updates: { channel: 'sms', phone: '06' } }))).toEqual({ ...draft, of: 'a@example.com', updates: { channel: 'sms', phone: '06' } });
  });
  it.each([null, '', 'null', '{', '[]', '{"step":"address"}', JSON.stringify({ ...draft, step: 'gone' }), JSON.stringify({ ...draft, address: { name: 1, country: 'FR' } }), JSON.stringify({ ...draft, address: { country: 'FR' } })])('is nothing when damaged: %s', (raw) => {
    expect(readDraft(raw)).toBeUndefined();
  });
  it('is only for the one who filled it in', () => {
    const mine = { ...draft, of: 'a@example.com' };
    expect(draftFor(mine, { email: 'a@example.com' }, true)).toBe(mine);
    expect(draftFor(mine, { email: 'b@example.com' }, false)).toBeUndefined();
    expect(draftFor(mine, null, false)).toBeUndefined();
  });
  it('goes along when someone signs in, unless their account has an address', () => {
    expect(draftFor(draft, null, false)).toBe(draft);
    expect(draftFor(draft, { email: 'a@example.com' }, false)).toBe(draft);
    expect(draftFor(draft, { email: 'a@example.com' }, true)).toBeUndefined();
  });
});

it('knows whose session is kept', () => {
  expect([null, 'null', '{', '{"email":""}', '{"email":"a@example.com","name":"A"}'].map(whose)).toEqual([null, null, null, '', 'a@example.com']);
});
