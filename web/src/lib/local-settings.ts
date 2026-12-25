// The shop's settings in the local stand-in, for `astro dev`. It follows
// infra/functions/settings.py. What is published here also goes to the dev
// server (published.mjs), so the shop's own pages show it as after a real one.
import homeFile from '@shop/home.json?raw';
import paymentsFile from '@shop/payments.json?raw';
import returnsFile from '@shop/returns.json?raw';
import shippingFile from '@shop/shipping.json?raw';
import shopFile from '@shop/shop.json?raw';
import { AccountError } from '@/lib/account';
import { loadStaff } from '@/lib/local-staff';
import { check, FIELDS, fits, historySize, same, type Field, type Settings, type SettingsAction, type Values, type Version } from '@/lib/settings';

export const SETTINGS_KEY = 'shop:local-settings';
type Changed = Partial<Values>;
export interface SettingsStore {
  versions: (Version & { values: Changed })[];
  draft?: Settings['draft'];
}

// As they are written, without what was published over them.
const files: Record<string, Record<string, unknown>> = { home: JSON.parse(homeFile), shop: JSON.parse(shopFile), returns: JSON.parse(returnsFile), shipping: JSON.parse(shippingFile), payments: JSON.parse(paymentsFile) };
const load = (): SettingsStore => JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{"versions":[]}') as SettingsStore;
const every = (changed: Changed): Values =>
  Object.fromEntries(FIELDS.map((f) => [f, f in changed ? changed[f] : (files[f.split('.')[0]!]![f.split('.')[1]!] ?? null)])) as Values;

/** Where to see each photo that was sent. */
const see = (values: unknown) => Object.fromEntries([...JSON.stringify(values).matchAll(/"photo":"(\w+)"/g)].map(([, photo]) => [photo, `/__dev/photo/${photo}`]));

export function state(s = load()): Settings {
  const live = s.versions[0];
  return {
    version: live?.version ?? 0,
    ...(live ? { at: live.at, by: live.by } : {}),
    values: every(live?.values ?? {}),
    ...(s.draft ? { draft: s.draft } : {}),
    history: s.versions.slice(0, historySize).map(({ values: _, ...v }) => v),
    photos: see([live?.values, s.draft?.values]),
    updates: true,
  };
}

/** Has the dev server's pages show a version; without one, the shop as its files say. */
export const showPublished = (version = 0, values: Changed = {}) => {
  const { plan, suspended } = loadStaff().terms ?? {};
  return fetch('/__dev/published', { method: 'POST', body: JSON.stringify({ version, values: { ...values, ...(plan ? { 'shop.plan': plan } : {}), ...(suspended ? { 'shop.suspended': true } : {}) } }) });
};
/** The shop as it is published now, after the platform changed its terms. */
export const showTerms = () => {
  const [live] = load().versions;
  return showPublished(live?.version, live?.values);
};

export async function act(action: SettingsAction, by: string): Promise<Settings> {
  const s = load();
  const at = new Date().toISOString();
  const live = every(s.versions[0]?.values ?? {});
  const draft = (values: Changed) => {
    if (!fits({ ...live, ...values } as Values)) throw new AccountError('settings.error.rejected');
    const changed = Object.fromEntries(Object.entries(values).filter(([f, v]) => !same(v, live[f as Field]))) as Changed;
    if (Object.keys(changed).length) s.draft = { values: changed, rev: crypto.randomUUID(), at, by };
    else delete s.draft;
  };
  if (action.do === 'save') {
    const given = Object.entries(action.values).map(([f, v]) => [f, check(f as Field, v)] as const);
    if (given.some(([, v]) => v === undefined)) throw new AccountError('settings.error.rejected');
    draft({ ...s.draft?.values, ...Object.fromEntries(given) });
  } else if (action.do === 'discard') delete s.draft;
  else if (action.do === 'restore') draft(every(s.versions.find((v) => v.version === action.version)?.values ?? {}));
  else if (action.do === 'publish') {
    if (!s.draft || s.draft.rev !== action.rev) throw new AccountError('settings.error.changed');
    const [last] = s.versions;
    const values = { ...last?.values, ...s.draft.values };
    s.versions.unshift({ version: (last?.version ?? 0) + 1, at, by, changed: Object.keys(s.draft.values).sort() as Field[], values });
    delete s.draft;
    await showPublished(s.versions[0]!.version, values);
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  return { ...state(s), ...(action.do === 'publish' || action.do === 'update' ? { started: true } : {}) };
}
