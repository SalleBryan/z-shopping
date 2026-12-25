import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/lib/i18n';
import plans from '@/data/plans.json';
import { daysAway, emblemOf, inOrder, inShopList, isOpen, nextFor, pageOf, shopLists, stages, type ShopFacts } from '@/lib/shops';
import { filesOf } from '../../new-shop.mjs';
import { inviteDays, quietDays } from '@/lib/staff';

const now = new Date('2026-12-25T10:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const owner = (more: Partial<NonNullable<ShopFacts['owner']>> = {}) => ({ name: 'Aicha', email: 'a@example.test', status: 'active' as const, since: ago(60), ...more });
const facts = (more: Partial<ShopFacts> = {}): ShopFacts => ({ id: 'a', name: 'Atelier Teranga', url: 'https://a.example.test/', locales: ['fr', 'en'], country: 'SN', currency: 'XOF', plan: 'pro', themeSeed: '#8A3B2E', online: true, products: 4, team: 1, owner: owner(), seen: ago(1), ...more });

describe('what a shop needs next', () => {
  it.each([
    ['nothing, once it is open', {}, 'open', false],
    ['whatever it was suspended for, before anything else', { suspended: { since: ago(2), why: 'unpaid' }, online: false }, 'suspended', false],
    ['nothing while it is being set up', { setup: { state: 'working', at: ago(0) }, online: false, products: undefined, owner: undefined }, 'setup', false],
    ['someone to run the command, where nothing does that by itself', { setup: { state: 'byHand', at: ago(3) }, online: false, products: undefined, owner: undefined }, 'byHand', true],
    ['another try, once setting it up stopped', { setup: { state: 'stuck', at: ago(0) }, online: false, products: undefined, owner: undefined }, 'stuck', true],
    ['its site, before what comes after it', { online: false, products: undefined, owner: undefined }, 'site', true],
    ['its site, also when it stops after opening', { online: false, products: undefined }, 'site', true],
    ['an owner', { owner: undefined, products: 0 }, 'owner', true],
    ['the owner to sign in', { owner: owner({ status: 'invited', since: ago(inviteDays - 1) }) }, 'waiting', false],
    ['a new invitation, once the first password has run out', { owner: owner({ status: 'invited', since: ago(inviteDays + 1) }) }, 'again', true],
    ['the owner to sign in, whose own password never runs out', { owner: owner({ status: 'invited', since: ago(90), known: true }) }, 'waiting', false],
    ['the first product', { products: 0 }, 'sale', false],
    ['a word, once nobody comes any more', { seen: ago(quietDays) }, 'quiet', true],
    ['nothing yet, a day before that', { seen: ago(quietDays - 1) }, 'open', false],
    ['a word, also before it opened', { products: 0, seen: undefined, owner: owner({ since: ago(quietDays) }) }, 'quiet', true],
  ] as const)('%s', (_, more, id, ours) => expect(nextFor(facts(more as Partial<ShopFacts>), now)).toEqual({ id, ours }));
  it('days are counted only once the owner has come in', () => {
    expect(daysAway(facts({ seen: ago(3.9) }), now)).toBe(3);
    expect(daysAway(facts({ owner: owner({ status: 'invited' }) }), now)).toBeUndefined();
    expect(daysAway(facts({ owner: undefined }), now)).toBeUndefined();
  });
});

describe('lists', () => {
  const all = [facts({ name: 'Zeta' }), facts({ name: 'Mid', products: 0 }), facts({ name: 'Quiet', seen: ago(40) }), facts({ name: 'Alpha' }), facts({ name: 'New', owner: undefined, products: 0 })];
  const names = (list: (typeof shopLists)[number]) => all.filter((s) => inShopList(s, list, now)).map((s) => s.name);
  it('a quiet shop is open and still something to do', () => {
    expect(names('open')).toEqual(['Zeta', 'Quiet', 'Alpha']);
    expect(names('todo')).toEqual(['Quiet', 'New']);
    expect(names('waiting')).toEqual(['Mid']);
    expect(names('all')).toHaveLength(all.length);
  });
  it('what the platform can do comes first', () => expect(inOrder(all, now, 'en').map((s) => s.name)).toEqual(['New', 'Quiet', 'Mid', 'Alpha', 'Zeta']));
  it('a shop is open only once every step is done', () => {
    expect(isOpen(facts())).toBe(true);
    expect(isOpen(facts({ online: false }))).toBe(false);
    expect(isOpen(facts({ suspended: { since: ago(1), why: 'asked' } }))).toBe(false);
  });
});

describe('what is shown of it', () => {
  it('its own pages, in a language it has', () => {
    expect(pageOf(facts(), 'en', '/admin/team/')).toBe('https://a.example.test/en/admin/team/');
    expect(pageOf(facts({ locales: ['pt'] }), 'en', '/')).toBe('https://a.example.test/pt/');
  });
  it('one that was just made has the emblem its site will have, with the letters it was given', () => {
    const file = filesOf({ id: 'a', name: 'Atelier Teranga', country: 'SN', delivery: '0', colour: '#8A3B2E', letters: 'ék' })['emblem.svg']!;
    expect(decodeURIComponent(emblemOf(facts({ letters: 'ék' })))).toBe(`data:image/svg+xml,${file.trim()}`);
  });
  it('its emblem, or its letters until there is one', () => {
    expect(decodeURIComponent(emblemOf(facts()))).toContain('>AT</text>');
    expect(emblemOf(facts({ emblem: '<svg id="own"/>' }))).toBe(`data:image/svg+xml,${encodeURIComponent('<svg id="own"/>')}`);
  });
  it('has words for every step, plan and list', () => {
    const keys = [...stages.map((s) => `shops.stage.${s.id}`), ...plans.plans.map((p) => `shops.plan.${p}`), ...shopLists.map((l) => `shops.list.${l}`), ...Object.keys(plans.features).flatMap((f) => [`plan.${f}`, `plan.${f}.needs`, `plan.${f}.lost`]), ...['suspended', 'setup.text.other', 'byHand', 'byHand.text', 'stuck', 'stuck.text', 'site', 'owner', 'again', 'waiting', 'quiet', 'sale', 'open'].map((n) => `shops.next.${n}`)];
    for (const messages of Object.values(MESSAGES)) for (const key of keys) expect(messages).toHaveProperty([key]);
  });
});
