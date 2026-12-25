import { describe, expect, it } from 'vitest';
import { releases as published } from '@/data/releases.json';
import invented from '@/dev/versions.json';
import { createI18n, MESSAGES } from '@/lib/i18n';
import type { ShopFacts } from '@/lib/shops';
import { byName, canUpdate, gains, inVersionList, missing, planOf, rollout, standing, suggested, versionLists, versionName, type Release, type ReleaseNote } from '@/lib/versions';

const [OLDEST, OLD, NEW] = ['2026-10-28', '2026-12-02', '2026-12-24'];
const at = '2026-12-25T10:00:00Z';
const owner = { name: 'Aicha', email: 'a@example.test', status: 'active' as const, since: at };
/** An open shop, one version behind. */
const facts = (id: string, more: Partial<ShopFacts> = {}): ShopFacts => ({ id, name: id, url: `https://${id}.example.test`, locales: ['en'], country: 'SN', currency: 'XOF', plan: 'essential', themeSeed: '#8A3B2E', online: true, products: 9, team: 1, owner, version: OLD, ...more });
const update = (state: NonNullable<ShopFacts['update']>['state'], to = NEW) => ({ update: { to: to!, state, at } });
const note = (more: Partial<ReleaseNote> = {}): ReleaseNote => ({ icon: 'x', for: 'team', text: 'Something', ...more });
const releases: Release[] = [{ id: NEW!, notes: [note(), note({ feature: 'warehouses' })] }, { id: OLD!, notes: [note({ feature: 'loyalty' })] }, { id: OLDEST!, notes: [note()] }];
const ids = (shops: ShopFacts[]) => shops.map((s) => s.id);

describe('which shop a version is tried on', () => {
  const first = (...shops: ShopFacts[]) => {
    const found = suggested(shops, NEW!, 'en');
    return found && [found.shop.id, found.why];
  };
  it('is one without customers yet, before any that is open', () => expect(first(facts('open', { products: 1 }), facts('new', { products: 0 }))).toEqual(['new', 'new']));
  it('is else the one with the fewest products on sale', () => expect(first(facts('big', { products: 40 }), facts('small', { products: 4 }))).toEqual(['small', 'few']));
  it('is a suspended one only when there is nothing else, since its door is closed', () => expect(first(facts('shut', { products: 0, suspended: { since: at, why: 'unpaid' } }), facts('open'))).toEqual(['open', 'few']));
  it('is the same one each time when they are alike', () => expect(first(facts('b'), facts('a'))).toEqual(['a', 'few']));
  it('is the only one there is', () => expect(first(facts('a'), facts('b', { version: NEW }))).toEqual(['a', 'only']));
  it('is never one that cannot be looked at', () => expect(first(facts('a', { online: false }), facts('b', { setup: { state: 'working', at } }), facts('c', update('working')))).toBeUndefined());
});

describe('how far a rollout is', () => {
  it.each([
    ['nobody has it', [facts('a'), facts('b')], 'try'],
    ['one is getting it', [facts('a', update('working')), facts('b')], 'trying'],
    ['its site has it, but the job has not said that it is done', [facts('a', { version: NEW, ...update('done') }), facts('b')], 'spreading'],
    ['that one stopped', [facts('a', update('stuck')), facts('b')], 'stopped'],
    ['one has it, and can be looked at', [facts('a', { version: NEW }), facts('b')], 'rest'],
    ['the others are getting it', [facts('a', { version: NEW }), facts('b', update('asked')), facts('c')], 'spreading'],
    ['one stopped and the next were held', [facts('a', { version: NEW }), facts('b', update('stuck')), facts('c', update('held'))], 'halted'],
    ['only the one that stopped is without it', [facts('a', { version: NEW }), facts('b', update('stuck'))], 'left'],
    ['everyone has it', [facts('a', { version: NEW }), facts('b', { version: NEW })], 'done'],
    ['everyone has it but one still being set up, which starts on it', [facts('a', { version: NEW }), facts('b', { version: undefined, setup: { state: 'working', at } })], 'done'],
    ['the one that had it was put back', [facts('a', { before: undefined }), facts('b')], 'try'],
    ['the one that had it is being put back', [facts('a', { version: NEW, ...update('working', OLD) }), facts('b')], 'rest'],
  ] as const)('%s', (_, shops, phase) => expect(rollout([...shops], NEW!).phase).toBe(phase));
  it('the others leave out what stopped, which is tried again on its own', () => {
    const now = rollout([facts('a', { version: NEW }), facts('b', update('stuck')), facts('c', update('held')), facts('d')], NEW!);
    expect([ids(now.rest), ids(now.stopped), now.all]).toEqual([['c', 'd'], ['b'], 4]);
  });
});

it('a shop takes one update at a time, and none while it is being set up or has no site', () => {
  expect(canUpdate(facts('a'), NEW!) && canUpdate(facts('a', { version: undefined, online: false }), NEW!) && canUpdate(facts('a', update('held')), NEW!)).toBe(true);
  for (const more of [update('asked'), { version: NEW }, { url: '' }, { setup: { state: 'done' as const, at } }]) expect(canUpdate(facts('a', more), NEW!)).toBe(false);
});

it('what is new in a shop is what it does not have yet, of its plan', () => {
  const count = (more: Partial<ShopFacts>) => gains(facts('a', more), missing(facts('a', more), releases) ?? []).length;
  expect([count({}), count({ plan: 'pro' }), count({ version: OLDEST, plan: 'prestige' }), count({ extras: ['warehouses'] }), count({ version: NEW })]).toEqual([1, 2, 3, 2, 0]);
  expect(missing(facts('a', { version: undefined }), releases)).toBeUndefined();
  expect([planOf(note()), planOf(note({ feature: 'warehouses' })), planOf(note({ feature: 'loyalty' }))]).toEqual([undefined, 'pro', 'prestige']);
});

it('lists: with it, without it, and what stopped before the others', () => {
  const shops = [facts('b', { version: NEW }), facts('c', update('stuck')), facts('a'), facts('new', { setup: { state: 'asked', at } })];
  expect(ids(byName(shops, 'en'))).toEqual(['c', 'a', 'b']);
  expect(versionLists.map((l) => shops.slice(0, 3).filter((s) => inVersionList(s, l, NEW!)).length)).toEqual([3, 2, 1]);
});

it('a version is called by its day, wherever someone is', () => {
  const en = createI18n('en');
  expect(versionName('2026-12-24', en)).toContain('24');
  expect(versionName('2026-12-24.2', en)).toBe(`${versionName('2026-12-24', en)} (2)`);
});

it('every version, state and step has its words, in every language', () => {
  for (const r of [...published, ...invented.releases]) for (const n of r.notes) for (const locale of Object.keys(MESSAGES)) expect((n.text as Record<string, string>)[locale], `${n.icon} ${locale}`).toBeTruthy();
  const states = ['has', 'behind', 'asked', 'working', 'done', 'held', 'stuck'] as const;
  expect(standing(facts('a', update('held')), NEW!)).toBe('held');
  for (const { has } of Object.keys(MESSAGES).map(createI18n)) {
    for (const s of states) expect(has(`updates.state.${s}`)).toBe(true);
    for (const key of ['trying', 'stopped', 'halted.one', 'halted.other', 'rest.one', 'rest.other', 'left', 'done']) expect(has(`updates.phase.${key.split('.')[0]}.text${key.includes('.') ? `.${key.split('.')[1]}` : ''}`)).toBe(true);
  }
});
