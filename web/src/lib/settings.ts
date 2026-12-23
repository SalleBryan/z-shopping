// What a shop changes by itself: which settings those are and within what
// limits is in src/data/settings.json, which the API checks too
// (infra/functions/settings.py); settings.cases.json holds the examples both
// are tested with. A change is a draft until it is published.
import settingsJson from '@/data/settings.json';
import type { I18n, Localized } from '@/lib/i18n';
import type { ShopReturns } from '@/lib/returns';
import { shop, type Business } from '@/lib/shop';

interface Line {
  type: 'line';
  max: number;
  required?: boolean;
  pattern?: string;
  /** Can be written in every language of the shop instead. */
  words?: boolean;
}
type Spec =
  | Line
  | { type: 'words'; max: number }
  | { type: 'number'; min: number; max: number }
  | { type: 'choice' | 'choices'; of: string[] }
  | { type: 'lines'; max: number; most: number; required?: boolean }
  | { type: 'rows'; most: number; required?: boolean; fields: Record<string, Spec> }
  | { type: 'group'; optional?: boolean; required?: boolean; fields: Record<string, Spec> };

/** Every setting by its name; null where the shop has none. */
export type Values = Record<string, unknown> & {
  'shop.description': Localized;
  'shop.business': Business | null;
  'returns.days': number;
  'returns.refundDays': number;
  'returns.sendBack': ShopReturns['sendBack'];
  'returns.outcomes': ShopReturns['outcomes'];
};
export type Field = keyof typeof settingsJson.fields;

export interface Version {
  version: number;
  at: string;
  by: string;
  changed: Field[];
}
export interface Settings {
  /** 0 until something is published. */
  version: number;
  at?: string;
  by?: string;
  /** What is in force. */
  values: Values;
  /** Only what differs from it. */
  draft?: { values: Partial<Values>; rev: string; at: string; by: string };
  /** Newest first. */
  history: Version[];
  /** Whether publishing updates the site by itself. */
  updates: boolean;
  /** After publishing: whether that update could be started. */
  started?: boolean;
}
export type SettingsAction =
  | { do: 'save'; values: Partial<Values> }
  | { do: 'discard' }
  | { do: 'restore'; version: number }
  | { do: 'publish'; rev: string }
  /** Tries the update of the site again. */
  | { do: 'update' };

export const { historySize, updateMinutes, sections } = settingsJson;
const specs = settingsJson.fields as unknown as Record<string, Spec>;
export const FIELDS = Object.keys(specs) as Field[];
export const businessFields = settingsJson.fields['shop.business'].fields;

const REFUSED = Symbol('refused');
const refuse = (): never => {
  throw REFUSED;
};

function line(spec: { max: number; pattern?: string }, value: unknown): string {
  if (typeof value !== 'string') return refuse();
  const text = value.trim().replace(/\s+/g, ' ');
  return text.length > spec.max || (text && spec.pattern && !new RegExp(spec.pattern).test(text)) ? refuse() : text;
}
function words(spec: { max: number }, value: unknown): Record<string, string> {
  const ids = shop.locales.map((x) => x.id);
  if (typeof value !== 'object' || !value || Object.keys(value).length !== ids.length) return refuse();
  return Object.fromEntries(ids.map((id) => [id, line(spec, (value as Record<string, unknown>)[id]) || refuse()]));
}
function group(fields: Record<string, Spec>, value: unknown): Record<string, unknown> | null {
  if (typeof (value ?? {}) !== 'object' || Array.isArray(value)) return refuse();
  const given = (value ?? {}) as Record<string, unknown>;
  if (Object.keys(given).some((k) => !fields[k])) return refuse();
  const kept: Record<string, unknown> = {};
  for (const [k, spec] of Object.entries(fields)) {
    const v = given[k] == null ? null : clean(spec, given[k]);
    if (v !== null && v !== '' && !(Array.isArray(v) && !v.length)) kept[k] = v;
  }
  if (!Object.keys(kept).length) return null;
  return Object.entries(fields).some(([k, spec]) => 'required' in spec && spec.required && !(k in kept)) ? refuse() : kept;
}
function clean(spec: Spec, value: unknown): unknown {
  switch (spec.type) {
    case 'words':
      return words(spec, value);
    case 'line':
      return spec.words && typeof value === 'object' ? words(spec, value) : line(spec, value);
    case 'number':
      return Number.isInteger(value) && (value as number) >= spec.min && (value as number) <= spec.max ? value : refuse();
    case 'choice':
      return spec.of.includes(value as string) ? value : refuse();
    case 'choices':
      return Array.isArray(value) && value.length && value.every((v) => spec.of.includes(v)) ? spec.of.filter((v) => value.includes(v)) : refuse();
    case 'lines':
    case 'rows': {
      if (!Array.isArray(value)) return refuse();
      const each = value.map((v) => (spec.type === 'lines' ? line(spec, v) : group(spec.fields, v))).filter(Boolean);
      return each.length > spec.most ? refuse() : each;
    }
    case 'group':
      return group(spec.fields, value) ?? (spec.optional ? null : refuse());
  }
}

/** The value as it is kept; undefined when it is not allowed. */
export function check<F extends Field>(field: F, value: unknown): Values[F] | undefined {
  try {
    return (specs[field] ? clean(specs[field], value) : refuse()) as Values[F];
  } catch (e) {
    if (e === REFUSED) return undefined;
    throw e;
  }
}
/** Whether one text of the business's details could be saved. */
export const lineFits = (spec: { max: number; pattern?: string }, text: string) => {
  try {
    return line(spec, text) !== undefined;
  } catch {
    return false;
  }
};

export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** What the shop would be with the draft published. */
export const withDraft = (s: Settings): Values => ({ ...s.values, ...s.draft?.values }) as Values;
export const changedFields = (s: Settings): Field[] => FIELDS.filter((f) => s.draft && f in s.draft.values);
export const termsIn = (v: Values): ShopReturns => ({ days: v['returns.days'], refundDays: v['returns.refundDays'], sendBack: v['returns.sendBack'], outcomes: v['returns.outcomes'] });

/**
 * Where the last publication stands, from the version the shop's pages were
 * built with: shown, on its way, taking longer than it should, or waiting for
 * someone to update the site.
 */
export function standing(s: Settings, shown: number | undefined, now = Date.now()): 'none' | 'shown' | 'coming' | 'late' | 'waits' {
  if (!s.version) return 'none';
  if (shown === undefined || shown >= s.version) return 'shown';
  if (!s.updates) return 'waits';
  return s.started === false || now - Date.parse(s.at ?? '') > updateMinutes * 60_000 ? 'late' : 'coming';
}

/** A setting's value in a few words, to say what changed. */
export function inShort(field: Field, value: unknown, { t, l, intl }: Pick<I18n, 't' | 'l' | 'intl'>): string {
  if (value == null) return t('settings.nothing');
  switch (specs[field]!.type) {
    case 'words':
      return l(value as Localized);
    case 'group':
      return (value as Business).name;
    case 'number':
      return t('return.period.days', { count: value as number });
    case 'choices':
      return new Intl.ListFormat(intl).format((value as string[]).map((v) => t(`settings.${field}.${v}`)));
    default:
      return t(`settings.${field}.${value as string}`);
  }
}
