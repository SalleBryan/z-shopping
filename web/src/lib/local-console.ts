// The console in the local stand-in, for `astro dev`. It follows
// infra/functions/console.py, so the pages behave the same against AWS. No
// email is sent: the code shown on the pages is also everyone's first password.
import { AccountError } from '@/lib/account';
import type { ConsoleBackend, ShopFile } from '@/lib/console';
import { admin, books, hash, LOCAL_CODE, strong, wait } from '@/lib/local-backend';
import { change, costs, edit, open, photo, products } from '@/lib/local-catalogue';
import { enter, loadStaff, saveStaff, termsNow, visiting, type LocalPerson, type StaffStore } from '@/lib/local-staff';
import { act, showTerms, state } from '@/lib/local-settings';
import { loadPlaces } from '@/lib/local-places';
import { change as changePromo, dayHere, every as everyPromo } from '@/lib/local-promos';
import { changePlaces, changeStock, stock } from '@/lib/local-stock';
import { shop } from '@/lib/shop';
import { canUpdate, rollout, type Release, type Versions } from '@/lib/versions';
import { releases as published } from '@/data/releases.json';
import { planIncludes } from '@/lib/plan';
import type { ShopProduct } from '@/lib/products';
import type { ShopFacts } from '@/lib/shops';
import { dayAt, daysAfter, daysOf, rules, soldIn, uncostedIn } from '@/lib/summary';
import { cans, logSize, platformRole, roleById, roles, type Suspension, type Team, type TeamChange } from '@/lib/staff';

const now = () => new Date().toISOString();
const note = (s: StaffStore, line: Omit<TeamChange, 'id' | 'at'>) => void (s.log = [{ id: crypto.randomUUID(), at: now(), ...line }, ...s.log].slice(0, logSize));
const owners = (s: StaffStore) => s.people.filter((p) => p.role === 'owner' && p.status === 'active').length;
const order = (p: LocalPerson) => roles.findIndex((r) => r.id === p.role);
const team = (s: StaffStore): Team => ({
  people: [...s.people].sort((a, b) => order(a) - order(b) || a.since.localeCompare(b.since)).map(({ hash: _, twoStep: __, ...p }) => p),
  log: s.log,
  ...(visiting(s) ? { support: s.support } : {}),
});
const waiting = (s: StaffStore) => {
  const found = s.people.find((p) => p.person === s.waiting);
  if (!found) throw new AccountError('auth.error.generic');
  return found;
};
const signedIn = (s: StaffStore, person: string) => {
  s.signedIn = person;
  delete s.waiting;
  saveStaff(s);
  return { done: true } as const;
};

/** Whether this person may see what the shop earns. */
const earns = (can: string[]) => can.includes('money.view') && planIncludes(termsNow().plan, 'summary', shop.extras);
/** A product without what it costs, for those who may not. */
function mine<T extends ShopProduct | undefined>(p: T, can: string[]): T {
  if (!p || earns(can)) return p;
  const { cost: _, ...rest } = p;
  return { ...rest, changes: p.changes.filter((c) => c.what !== 'cost') } as T;
}

/** Only the platform's own people get past here. */
function platformOnly() {
  const s = loadStaff();
  if (!s.signedIn || s.platform?.person !== s.signedIn) throw new AccountError('admin.error.role');
  return s;
}
/** This shop, whose site says the same of itself as it would to the platform. */
async function hereNow(s: StaffStore): Promise<ShopFacts> {
  const { plan: built, suspended: shut, ...site } = (await (await fetch('/shop-status.json', { cache: 'no-store' })).json()) as Pick<ShopFacts, 'name' | 'themeSeed' | 'products' | 'emblem' | 'plan'> & { suspended: boolean };
  const terms = termsNow(s);
  const owner = s.people.filter((p) => p.role === 'owner').sort((a, b) => a.status.localeCompare(b.status) || b.since.localeCompare(a.since))[0];
  const seen = s.people.flatMap((p) => p.seen ?? []).sort().at(-1);
  const { id, country, currency, extras } = shop;
  return {
    ...{ id, url: location.origin, locales: shop.locales.map((l) => l.id), country, currency, online: true, ...site, ...terms, team: s.people.length },
    ...(extras ? { extras } : {}),
    ...(built !== terms.plan || shut !== !!terms.suspended ? { behind: true } : {}),
    ...(owner ? { owner } : {}),
    ...(seen ? { seen } : {}),
    ...(visiting(s) ? { support: s.support } : {}),
    ...runOf(s, id),
  };
}
const betweenUs = (e: TeamChange) => ['create', 'plan', 'suspend', 'reopen', 'update', 'updateBack', 'support', 'supportEnd'].includes(e.what) || !!e.platform || (e.what === 'join' && e.role === 'owner');
/** How long setting up a new shop takes in the preview: when it is at work, when its site is built, when that answers. */
const SET_UP_MS = [4_000, 16_000, 28_000] as const;
/** Moves the shops that are being set up along, as the job on AWS does. */
function follow(s: StaffStore) {
  for (const [id, since] of Object.entries(s.made ?? {})) {
    const found = s.shops?.find((x) => x.id === id);
    if (!found?.setup) continue;
    const gone = Date.now() - Date.parse(since);
    const state = gone < SET_UP_MS[0] ? 'asked' : gone < SET_UP_MS[1] ? 'working' : gone < SET_UP_MS[2] ? 'done' : undefined;
    if (state === found.setup.state) continue;
    if (state) found.setup = { state, at: now() };
    else {
      delete found.setup;
      Object.assign(found, { online: true, products: 0, url: `https://${id}.example.test` });
      s.runs = { ...s.runs, [id]: { version: listed(s)[0]!.id } };
    }
  }
  saveStaff(s);
}
const listed = (s: StaffStore): Release[] => s.releases ?? (published as Release[]);
/** What is known of a shop's version; without invented ones, this shop's site has said it already. */
function runOf(s: StaffStore, id: string): Pick<ShopFacts, 'version' | 'update' | 'before'> {
  const { since: _, stops: __, ...run } = s.runs?.[id] ?? {};
  return run;
}
/** How long an update takes in the preview: when it is at work, when its site is built, when that answers. */
const UPDATE_MS = [2_500, 9_000, 15_000] as const;
/** Moves updates along, as the job on AWS does: one that stops leaves those that had not begun as they were. */
function followUpdates(s: StaffStore) {
  const runs = Object.values(s.runs ?? {}).filter((r) => r.update && r.since);
  for (const r of runs) {
    const gone = Date.now() - r.since!;
    const to = r.update!.to;
    const state = gone < UPDATE_MS[0] ? 'asked' : gone < UPDATE_MS[1] ? 'working' : gone < UPDATE_MS[2] ? 'done' : undefined;
    if (r.stops && state !== 'asked' && gone > (UPDATE_MS[0] + UPDATE_MS[1]) / 2) {
      r.update = { to, state: 'stuck', at: now() };
      delete r.since;
      delete r.stops;
      for (const other of runs) if (other.update?.to === to && other.update.state === 'asked') (other.update = { to, state: 'held', at: now() }), delete other.since;
    } else if (r.since && state !== r.update!.state) {
      if (state) r.update = { to, state, at: now() };
      else {
        const older = listed(s).findIndex((x) => x.id === r.version) > listed(s).findIndex((x) => x.id === to);
        if (older) r.before = r.version;
        else delete r.before;
        r.version = to;
        delete r.update;
        delete r.since;
      }
    }
  }
  saveStaff(s);
}
async function everyVersion(s: StaffStore): Promise<Versions> {
  follow(s);
  followUpdates(s);
  return { releases: listed(s), byItself: true, shops: [await hereNow(s), ...(s.shops ?? []).map((x) => ({ ...x, ...runOf(s, x.id) }))] };
}

/** How long another shop's site takes to follow, in the preview. */
const FOLLOWS_MS = 25_000;
async function fileOf(s: StaffStore, id: string): Promise<ShopFile> {
  if (id === shop.id) return { shop: await hereNow(s), log: s.log.filter(betweenUs) };
  follow(s);
  const found = s.shops?.find((x) => x.id === id);
  if (!found) throw new AccountError('order.error.not-found');
  const log = s.logs?.[id] ?? [];
  const last = log.find((e) => ['plan', 'suspend', 'reopen'].includes(e.what));
  if (found.behind && last && Date.now() - Date.parse(last.at) > FOLLOWS_MS) {
    delete found.behind;
    saveStaff(s);
  }
  return { shop: found, log };
}

const impl: ConsoleBackend = {
  accounts: {
    async me() {
      const s = loadStaff();
      if (!s.signedIn) return null;
      const { suspended } = termsNow(s);
      const place = { id: shop.id, name: shop.name, url: location.origin, ...(suspended ? { suspended } : {}) };
      const p = s.people.find((x) => x.person === s.signedIn);
      if (!p) {
        const ours = s.platform?.person === s.signedIn ? s.platform : undefined;
        return { id: s.signedIn, name: ours?.name ?? '', email: ours?.email ?? s.signedIn, shops: ours ? [{ ...place, role: 'platform', can: [...platformRole.can, ...(visiting(s) ? platformRole.visiting : []), ...platformRole.everywhere] }] : [] };
      }
      const twoStep = !!roleById(p.role)?.twoStep && !p.twoStep;
      if (!twoStep) {
        if (p.status === 'invited') {
          Object.assign(p, { status: 'active', since: now() });
          note(s, { what: 'join', about: p.name, role: p.role });
        }
        p.seen = now();
        saveStaff(s);
      }
      return { id: p.person, name: p.name, email: p.email, shops: [{ ...place, role: p.role, can: [...cans(p.role, p.extra), ...(s.platform?.person === s.signedIn ? platformRole.everywhere : [])], ...(p.place && roleById(p.role)?.onePlace ? { place: p.place } : {}) }, ...(s.elsewhere ?? [])], ...(twoStep ? { twoStep } : {}) };
    },
    async signIn(email, password) {
      await wait();
      const s = loadStaff();
      const id = email.toLowerCase();
      const p = s.people.find((x) => x.email === id);
      if (!p || (p.hash ? p.hash !== (await hash(id, password)) : password !== LOCAL_CODE)) throw new AccountError('auth.error.credentials');
      s.waiting = p.person;
      saveStaff(s);
      if (p.status === 'invited' && !p.hash) return { done: false, next: 'new-password' };
      return p.twoStep ? { done: false, next: 'totp' } : signedIn(s, p.person);
    },
    async newPassword(password) {
      await wait();
      const s = loadStaff();
      const p = waiting(s);
      if (!strong(password)) throw new AccountError('auth.error.password');
      p.hash = await hash(p.email, password);
      return signedIn(s, p.person);
    },
    async confirmTotp(code) {
      await wait();
      const s = loadStaff();
      if (code !== LOCAL_CODE) throw new AccountError('auth.error.code');
      return signedIn(s, waiting(s).person);
    },
    async startTwoStep() {
      const { signedIn: email } = loadStaff();
      const secret = 'PREVIEWPREVIEWPREVIEWPREVIEW2345';
      return { secret, uri: `otpauth://totp/${encodeURIComponent(`${shop.name}:${email}`)}?secret=${secret}&issuer=${encodeURIComponent(shop.name)}` };
    },
    async finishTwoStep(code) {
      await wait();
      const s = loadStaff();
      const p = s.people.find((x) => x.person === s.signedIn);
      if (!p || code !== LOCAL_CODE) throw new AccountError('auth.error.code');
      p.twoStep = true;
      saveStaff(s);
    },
    requestReset: async () => void (await wait()),
    async confirmReset(email, code, password) {
      await wait();
      const s = loadStaff();
      const p = s.people.find((x) => x.email === email.toLowerCase());
      if (!p || code !== LOCAL_CODE) throw new AccountError('auth.error.code');
      if (!strong(password)) throw new AccountError('auth.error.password');
      p.hash = await hash(p.email, password);
      saveStaff(s);
    },
    async signOut() {
      saveStaff({ ...loadStaff(), signedIn: null });
    },
  },
  orders: admin,
  async shops() {
    await wait();
    const s = platformOnly();
    follow(s);
    return [await hereNow(s), ...(s.shops ?? [])];
  },
  async create(a) {
    await wait();
    const s = platformOnly();
    if (a.id === shop.id || s.shops?.some((x) => x.id === a.id)) throw new AccountError('newShop.error.taken');
    const plan = a.plan!;
    s.shops = [
      ...(s.shops ?? []),
      { id: a.id, name: a.name.trim(), url: '', locales: a.languages!.split(','), country: a.country, currency: a.currency!, plan, themeSeed: a.colour!.toUpperCase(), letters: a.letters!, online: false, team: 0, setup: { state: 'asked', at: now() } },
    ];
    s.logs = { ...s.logs, [a.id]: [{ id: crypto.randomUUID(), at: now(), by: s.platform!.name, platform: true, what: 'create', plan }] };
    s.made = { ...s.made, [a.id]: now() };
    saveStaff(s);
    return fileOf(s, a.id);
  },
  async versions() {
    await wait();
    return everyVersion(platformOnly());
  },
  async setVersions(action) {
    await wait();
    const s = platformOnly();
    const { shops, releases } = await everyVersion(s);
    const newest = releases[0]!.id;
    const changed = () => new AccountError('updates.error.changed');
    /** Several at once begin one after the other, as those a job has no room for yet. */
    const ask = (id: string, to: string, what: 'update' | 'updateBack', turn = 0) => {
      const run = ((s.runs ??= {})[id] ??= {});
      const older = releases.findIndex((x) => x.id === run.version) > releases.findIndex((x) => x.id === to);
      if (older) run.before = run.version;
      Object.assign(run, { update: { to, state: 'asked', at: now() }, since: Date.now() + turn * 1_500 });
      const line: TeamChange = { id: crypto.randomUUID(), at: now(), by: s.platform!.name, platform: true, what, to };
      if (id === shop.id) s.log = [line, ...s.log].slice(0, logSize);
      else s.logs = { ...s.logs, [id]: [line, ...(s.logs?.[id] ?? [])] };
    };
    if (action.do === 'update') {
      const asked = action.shops.map((id) => shops.find((x) => x.id === id));
      const { tried, at } = rollout(shops, newest);
      if (action.to !== newest || !asked.length || !asked.every((x) => x && canUpdate(x, newest)) || (!tried && (asked.length > 1 || at.length))) throw changed();
      action.shops.forEach((id, i) => ask(id, newest, 'update', i));
    } else {
      const found = shops.find((x) => x.id === action.shop);
      const { state, to } = found?.update ?? {};
      if (action.do === 'again' && to && (state === 'stuck' || state === 'held')) ask(action.shop, to, 'update');
      else if (action.do === 'back' && found?.before && (!state || state === 'stuck' || state === 'held')) ask(action.shop, found.before, 'updateBack');
      else throw changed();
    }
    saveStaff(s);
    return everyVersion(s);
  },
  async shop(id) {
    await wait();
    return fileOf(platformOnly(), id);
  },
  async settle(id, action) {
    await wait();
    const s = platformOnly();
    if (action.do === 'tell') return { ...(await fileOf(s, id)), told: true };
    const other = s.shops?.find((x) => x.id === id);
    if (action.do === 'setUp') {
      if (other?.setup?.state !== 'stuck') throw new AccountError('shops.error.changed');
      other.setup = { state: 'asked', at: now() };
      s.made = { ...s.made, [id]: now() };
      saveStaff(s);
      return fileOf(s, id);
    }
    const terms: { plan?: string; suspended?: Suspension } = id === shop.id ? (s.terms ??= {}) : other!;
    const line: TeamChange = { id: crypto.randomUUID(), at: now(), by: s.platform!.name, platform: true, what: action.do };
    if (action.do === 'plan') {
      Object.assign(line, { plan: action.plan, planWas: terms.plan ?? shop.plan });
      terms.plan = action.plan;
    } else if (!!terms.suspended === (action.do === 'suspend')) throw new AccountError('shops.error.changed');
    else if (action.do === 'suspend') {
      line.why = action.why;
      terms.suspended = { since: now(), why: action.why };
    } else delete terms.suspended;
    if (other) {
      // One that is not online has no site that could be behind.
      if (other.online) other.behind = true;
      s.logs = { ...s.logs, [id]: [line, ...(s.logs?.[id] ?? [])] };
    } else s.log = [line, ...s.log].slice(0, logSize);
    saveStaff(s);
    // This shop's own pages follow at once.
    if (!other) await showTerms();
    return { ...(await fileOf(s, id)), told: true };
  },
  async team() {
    await wait();
    const { s, can } = enter();
    if (!can.some((c) => c === 'team.manage' || c === 'team.first')) throw new AccountError('admin.error.role');
    return team(s);
  },
  async change(_shop, action) {
    await wait();
    const { s, who, can, platform } = enter();
    if (!can.some((c) => c === 'team.manage' || c === 'team.first') || (platform && !['invite', 'resend', 'remove'].includes(action.do))) throw new AccountError('admin.error.role');
    const by = { by: who.name, ...(platform ? { platform } : {}) };
    if (action.do === 'support') {
      if (action.days) s.support = new Date(Date.now() + action.days * 86_400_000).toISOString();
      else delete s.support;
      note(s, { what: action.days ? 'support' : 'supportEnd', ...by, ...(action.days ? { days: action.days } : {}) });
    } else if (action.do === 'invite') {
      const email = action.email.trim().toLowerCase();
      if (s.people.some((p) => p.email === email)) throw new AccountError('admin.error.already');
      if (platform && (action.role !== 'owner' || owners(s))) throw new AccountError('admin.error.role');
      const { name, role, extra, place } = action;
      s.people.push({ person: email, name: name.trim(), email, role, ...(extra.length ? { extra } : {}), ...(place ? { place } : {}), status: 'invited', since: now() });
      note(s, { what: 'invite', ...by, about: name.trim(), role });
    } else {
      const p = s.people.find((x) => x.person === action.person);
      if (!p || (action.do === 'resend' && p.status !== 'invited')) throw new AccountError('team.error.changed');
      if (p.person === who.person) throw new AccountError('admin.error.self');
      if (platform && p.status !== 'invited') throw new AccountError('admin.error.role');
      const last = p.role === 'owner' && p.status === 'active' && owners(s) < 2;
      if (action.do === 'resend') {
        p.since = now();
        delete p.hash;
        note(s, { what: 'resend', ...by, about: p.name });
      } else if (action.do === 'change') {
        if (last && action.role !== 'owner') throw new AccountError('team.error.changed');
        note(s, { what: 'change', ...by, about: p.name, role: action.role, was: p.role });
        Object.assign(p, { role: action.role, extra: action.extra, place: action.place });
      } else {
        if (last) throw new AccountError('team.error.changed');
        s.people = s.people.filter((x) => x !== p);
        note(s, { what: 'remove', ...by, about: p.name, was: p.role });
      }
    }
    saveStaff(s);
    return { ...team(s), ...(action.do === 'invite' ? { known: false } : {}) };
  },
  async settings() {
    await wait();
    enter('settings.edit');
    return state();
  },
  async set(action) {
    await wait();
    return act(action, enter('settings.edit').who.name);
  },
  async products() {
    await wait();
    const { can } = enter('products.edit');
    const all = products();
    return { ...all, products: all.products.map((p) => mine(p, can)) };
  },
  async setProduct(action) {
    await wait();
    const { who, can } = enter('products.edit');
    if (action.do === 'cost' && !earns(can)) throw new AccountError('admin.error.role');
    return mine(change(action, who.name), can);
  },
  async piece(id) {
    await wait();
    const { can } = enter('products.edit');
    const found = open(id);
    return { ...found, product: mine(found.product, can) };
  },
  async setPiece(action) {
    await wait();
    const { who, can } = enter('products.edit');
    const found = await edit(action, who.name);
    return { ...found, ...(found.product ? { product: mine(found.product, can) } : {}) };
  },
  async photo(file, of = 'products') {
    await wait();
    enter(of === 'products' ? 'products.edit' : 'settings.edit');
    return photo(file);
  },
  async promos() {
    await wait();
    enter('products.edit');
    return everyPromo();
  },
  async setPromo(action) {
    await wait();
    return changePromo(action, enter('products.edit').who.name);
  },
  async summary() {
    await wait();
    if (!earns(enter('money.view').can)) throw new AccountError('admin.error.role');
    const { orders: every, cash } = books();
    const [today, known] = [dayHere(), costs()];
    const orders = every.filter((o) => dayAt(o.createdAt, shop.country) > daysAfter(today, -rules.days));
    return { today, days: daysOf(orders, known, today, shop.country), uncosted: uncostedIn(orders, known), sold: soldIn(orders), cash };
  },
  async stock() {
    await wait();
    enter('stock.edit');
    return stock();
  },
  async setStock(action) {
    await wait();
    const { who, place } = enter('stock.edit');
    return changeStock(action, { name: who.name, place });
  },
  async places() {
    enter('stock.edit');
    return loadPlaces();
  },
  async setPlaces(list, rev) {
    await wait();
    return changePlaces(list, rev, enter('settings.edit').who.name);
  },
};

export default impl;
