import { describe, expect, it } from 'vitest';
import type { OrderAction } from '@/lib/admin';
import { MESSAGES } from '@/lib/i18n';
import { cans, consolePages, inviteDays, inviteEnds, needed, onlyOwner, pagesFor, permissions, platformRole, roles, under, type Person } from '@/lib/staff';
import cases from './staff.cases.json';

const person = (more: Partial<Person> = {}): Person => ({ person: 'p', name: 'Grace', email: 'g@example.test', role: 'orders', status: 'active', since: '2026-12-01T10:00:00Z', ...more });

describe('roles', () => {
  it.each(cases.can)('$role with $extra', ({ role, extra, can }) => expect(cans(role, extra).sort()).toEqual([...can].sort()));
  it.each(cases.needs)('$action.do takes $needs', ({ action, paid, needs }) => expect(needed(action as OrderAction, paid)).toBe(needs));
  it('every extra says what it means', () => {
    for (const id of new Set(roles.flatMap((r) => r.may))) for (const messages of Object.values(MESSAGES)) expect(messages).toHaveProperty(`team.extra.${id}`);
  });
  it('every permission is given by a role, and every role opens a page', () => {
    for (const p of permissions) expect(roles.some((r) => r.can.includes(p.id))).toBe(true);
    for (const r of roles) expect(pagesFor(r.can).length).toBeGreaterThan(0);
  });
});

describe('pages', () => {
  it('owners and managers change the settings', () => {
    expect(roles.filter((r) => pagesFor(r.can).some((p) => p.id === 'settings')).map((r) => r.id)).toEqual(['owner', 'manager']);
  });
  it('only an owner, or the platform, sees the team', () => {
    expect(roles.filter((r) => pagesFor(r.can).some((p) => p.id === 'team')).map((r) => r.id)).toEqual(['owner']);
    expect(pagesFor(platformRole.can).map((p) => p.id)).toEqual(['team']);
    // The bar of a phone has room for five; the others are opened from one of them.
    for (const r of roles) expect(pagesFor(r.can).filter((p) => !under(p)).length).toBeLessThanOrEqual(5);
    for (const p of consolePages) if (under(p)) for (const r of roles) if (pagesFor([...r.can, ...r.may]).includes(p)) expect(pagesFor(r.can).map((x) => x.id)).toContain(under(p));
    expect(roles.some((r) => pagesFor(r.can).some((p) => p.id === 'shops'))).toBe(false);
    expect(pagesFor(platformRole.everywhere).map((p) => p.id)).toEqual(['shops', 'updates']);
    // Let in to help, it can look, and still not change the shop.
    expect(pagesFor([...platformRole.can, ...platformRole.visiting]).map((p) => p.id)).toEqual(['orders', 'team']);
  });
});

describe('invitations', () => {
  it('a first password runs out', () => {
    expect(inviteEnds(person({ status: 'invited' }))).toEqual(new Date(Date.parse('2026-12-01T10:00:00Z') + inviteDays * 86_400_000));
    expect(inviteEnds(person({ status: 'invited', known: true }))).toBeUndefined();
    expect(inviteEnds(person())).toBeUndefined();
  });
  it('one owner alone is worth a word', () => {
    expect(onlyOwner([person({ role: 'owner' }), person()])).toBe(true);
    expect(onlyOwner([person({ role: 'owner' }), person({ role: 'owner', status: 'invited' })])).toBe(false);
    expect(onlyOwner([person()])).toBe(false);
  });
});
