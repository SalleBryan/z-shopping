// What a shop changes by itself: which settings those are and within what
// limits is in src/data/settings.json, which the API checks too
// (infra/functions/settings.py); settings.cases.json holds the examples both
// are tested with. A change is a draft until it is published.
import { same } from '@/lib/same';
import methodsJson from '@/data/payment-methods.json';
import settingsJson from '@/data/settings.json';
import taxonomy from '@/data/taxonomy.json';
import type { Emblem } from '@/lib/emblem.mjs';
import { areaProblems, fold, type DeliveryArea, type DeliveryMethod, type DeliveryTerms } from '@/lib/delivery-areas';
import type { Cover, Editorial, Featured, SectionId, Tile } from '@/lib/home';
import type { I18n, Localized } from '@/lib/i18n';
import { COUNTRIES } from '@/lib/market';
import type { GuestRule, ShopPayment } from '@/lib/payments';
import type { ShopReturns } from '@/lib/returns';
import { shop, type Business, type ShopHours, type ShopPlace, type Span } from '@/lib/shop';
// As the shop started, whatever it changed since.
import paymentsFile from '@shop/payments.json?raw';

interface Areas {
  type: 'areas';
  most: number;
  /** The most cities, regions or postcodes of one. */
  parts: number;
  /** The longest name of one. */
  max: number;
  amount: number;
  days: number;
}
interface Line {
  type: 'line';
  max: number;
  required?: boolean;
  optional?: boolean;
  pattern?: string;
  /** Can be written in every language of the shop instead. */
  words?: boolean;
}
interface Marks {
  type: 'emblem';
  required?: boolean;
  /** The most letters of one. */
  letters: number;
  frames: string[];
  grounds: string[];
  metals: string[];
}
interface Times {
  type: 'hours';
  optional?: boolean;
  /** The most pieces of one day. */
  spans: number;
}
type Spec =
  | Line
  | { type: 'words'; max: number; required?: boolean; optional?: boolean }
  | { type: 'number'; min: number; max: number }
  | { type: 'choice' | 'choices' | 'order'; of: string[] }
  | { type: 'photo' | 'department' | 'piece'; required?: boolean }
  /** `orNone`: none at all will do too, when the page can do without. */
  | { type: 'pieces'; least: number; most: number; required?: boolean; orNone?: boolean }
  | { type: 'lines'; max: number; most: number; required?: boolean }
  | { type: 'rows'; least?: number; most: number; required?: boolean; fields: Record<string, Spec> }
  | { type: 'colour'; required?: boolean }
  | Marks
  | Areas
  | Times
  | { type: 'methods'; most: number; max: number; icons: string[] }
  | { type: 'payments'; most: number; areas: number; amount: number; first: number[] }
  | { type: 'group'; optional?: boolean; required?: boolean; fields: Record<string, Spec> };

/** Every setting by its name; null where the shop has none. */
export type Values = Record<string, unknown> & {
  'shop.description': Localized;
  'shop.business': Business | null;
  'shop.place': ShopPlace | null;
  'shop.hours': ShopHours | null;
  'shop.name': string;
  'shop.wordmark': string | null;
  'shop.emblem': Emblem | null;
  'shop.themeSeed': string;
  'returns.days': number;
  'returns.refundDays': number;
  'returns.sendBack': ShopReturns['sendBack'];
  'returns.outcomes': ShopReturns['outcomes'];
  'shipping.areas': DeliveryArea[];
  'shipping.methods': DeliveryMethod[];
  'payments.methods': ShopPayment[];
  'payments.guests': GuestRule;
  'home.cover': Cover;
  'home.tiles': Tile[];
  'home.spotlight'?: string;
  'home.sections': SectionId[];
  'home.featured': Featured;
  'home.editorial': Editorial;
  'home.showcase': string;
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
  /** Where to see each photo that was sent. */
  photos?: Record<string, string>;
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

export const { historySize, updateMinutes, pages, sections } = settingsJson;
export type SettingsPageId = 'shop' | 'brand' | 'home' | 'delivery';
const specs = settingsJson.fields as unknown as Record<string, Spec>;
export const FIELDS = Object.keys(specs) as Field[];
export const businessFields = settingsJson.fields['shop.business'].fields;
export const placeFields = settingsJson.fields['shop.place'].fields;
export const hourLimits = settingsJson.fields['shop.hours'];
export const areaLimits = settingsJson.fields['shipping.areas'];
export const methodLimits = settingsJson.fields['shipping.methods'];
export const paymentLimits = settingsJson.fields['payments.methods'];
/** What the shop delivers and is paid by: they name each other, so they are checked together. */
export const SELLING = ['shipping.areas', 'shipping.methods', 'payments.methods', 'payments.guests'] as const satisfies Field[];
/** The ways to pay the shop was set up with, and who takes the money for each; neither is the shop's to change. */
export const connected = (JSON.parse(paymentsFile) as { methods: ShopPayment[] }).methods;

const REFUSED = Symbol('refused');
const refuse = (): never => {
  throw REFUSED;
};

function line(spec: { max: number; pattern?: string }, value: unknown): string {
  if (typeof value !== 'string') return refuse();
  const text = value.trim().replace(/\s+/g, ' ');
  return text.length > spec.max || (text && spec.pattern && !new RegExp(spec.pattern).test(text)) ? refuse() : text;
}
function words(spec: { max: number; optional?: boolean }, value: unknown): Record<string, string> | null {
  const ids = shop.locales.map((x) => x.id);
  if (typeof value !== 'object' || !value || Object.keys(value).length !== ids.length) return refuse();
  const each = ids.map((id) => [id, line(spec, (value as Record<string, unknown>)[id])] as const);
  if (spec.optional && each.every(([, text]) => !text)) return null;
  return each.every(([, text]) => text) ? Object.fromEntries(each) : refuse();
}
function group(fields: Record<string, Spec>, value: unknown): Record<string, unknown> | null {
  if (typeof (value ?? {}) !== 'object' || Array.isArray(value)) return refuse();
  const given = (value ?? {}) as Record<string, unknown>;
  if (Object.keys(given).some((k) => !fields[k])) return refuse();
  const kept: Record<string, unknown> = {};
  for (const [k, spec] of Object.entries(fields)) {
    const v = given[k] == null ? null : clean(spec, given[k]);
    if (v !== null && v !== '' && !(Array.isArray(v) && !v.length && !('orNone' in spec && spec.orNone))) kept[k] = v;
  }
  if (!Object.keys(kept).length) return null;
  return Object.entries(fields).some(([k, spec]) => 'required' in spec && spec.required && !(k in kept)) ? refuse() : kept;
}

type Row = Record<string, unknown>;
const SLUG = /^(?=.{1,40}$)[a-z0-9]+(-[a-z0-9]+)*$/;
const id = (value: unknown): string => (typeof value === 'string' && SLUG.test(value) ? value : refuse());
const whole = (value: unknown, least: number, most: number): number => (Number.isInteger(value) && (value as number) >= least && (value as number) <= most ? (value as number) : refuse());
const known = (value: unknown, required: string[], optional: string[] = []): Row => {
  if (typeof value !== 'object' || !value || Array.isArray(value)) return refuse();
  const keys = Object.keys(value);
  return required.every((k) => keys.includes(k)) && keys.every((k) => required.includes(k) || optional.includes(k)) ? (value as Row) : refuse();
};
/** Things that each have an id of their own. */
function several<T extends { id: string }>(most: number, value: unknown, one: (v: unknown) => T): T[] {
  if (!Array.isArray(value) || !value.length || value.length > most) return refuse();
  const each = value.map(one);
  return new Set(each.map((x) => x.id)).size === each.length ? each : refuse();
}
/** Texts that are all different, as `same` compares them. */
function texts(value: unknown, most: number, one: (v: unknown) => string, same = (s: string) => s): string[] {
  if (!Array.isArray(value) || value.length > most) return refuse();
  const kept = new Map<string, string>();
  for (const text of value.map(one)) if (!kept.has(same(text))) kept.set(same(text), text);
  return [...kept].filter(([key]) => key).map(([, text]) => text);
}
const PIECE = /^[a-z0-9-]{1,80}$/;
const piece = (value: unknown): string => (typeof value === 'string' && PIECE.test(value) ? value : refuse());
const DEPARTMENTS = taxonomy.map((c) => c.id);
const PHOTO = { src: /^(\.\.\/\.\.\/assets|\.\/assets)(\/[a-z0-9-]+)+\.(jpg|png|webp)$/, photo: /^[0-9a-f]{32}$/ };
/** One of the site's own files, or one that was sent. */
function photo(value: unknown): Row {
  const [[kind, name] = [], ...more] = Object.entries((value ?? {}) as Row);
  return !more.length && (kind === 'src' || kind === 'photo') && typeof name === 'string' && PHOTO[kind].test(name) ? { [kind]: name } : refuse();
}
/** The shop's letters, or its logo, in a frame; null for the drawing it was set up with. */
function emblem(spec: Marks, value: unknown): Row | null {
  if (value === null) return null;
  const drawn = typeof value === 'object' && !!value && 'letters' in value;
  const v = known(value, ['frame', 'ground', 'metal', ...(drawn ? ['letters'] : ['photo', 'fill'])]);
  const look = { frame: v.frame, ground: v.ground, metal: v.metal };
  if (![spec.frames.includes(v.frame as string), spec.grounds.includes(v.ground as string), spec.metals.includes(v.metal as string)].every(Boolean)) return refuse();
  if (drawn) return typeof v.letters === 'string' && [...v.letters].length <= spec.letters && /^[\p{L}\p{Nd}&]+$/u.test(v.letters) ? { ...look, letters: v.letters } : refuse();
  return typeof v.photo === 'string' && PHOTO.photo.test(v.photo) && typeof v.fill === 'boolean' ? { ...look, photo: v.photo, fill: v.fill } : refuse();
}
const countryCode = (value: unknown): string => (COUNTRIES.includes(value as string) ? (value as string) : refuse());
/** The beginning of a postcode, as it is compared. */
export const postcodeStart = (value: string) => value.replace(/[\s-]/g, '').toUpperCase();
const postcode = (value: unknown): string => {
  const text = typeof value === 'string' ? postcodeStart(value) : '';
  return /^[A-Z0-9]{1,10}$/.test(text) ? text : refuse();
};

function terms(spec: Areas, value: unknown): DeliveryTerms {
  const { price, freeOver, days } = known(value, ['price', 'days'], ['freeOver']);
  if (!Array.isArray(days) || days.length !== 2) return refuse();
  const soonest = whole(days[0], 0, spec.days);
  return { price: whole(price, 0, spec.amount), ...(freeOver == null ? {} : { freeOver: whole(freeOver, 1, spec.amount) }), days: [soonest, whole(days[1], soonest, spec.days)] };
}
function area(spec: Areas, value: unknown): DeliveryArea {
  const v = known(value, ['id', 'countries', 'methods'], ['except', 'regions', 'cities', 'postcodes']);
  const methods = v.methods;
  if (typeof methods !== 'object' || !methods || Array.isArray(methods)) return refuse();
  const everywhere = v.countries === '*';
  const countries = everywhere ? '*' : texts(v.countries, COUNTRIES.length, countryCode);
  if (!countries.length) return refuse();
  const parts = {
    except: everywhere ? texts(v.except ?? [], COUNTRIES.length, countryCode) : [],
    regions: texts(v.regions ?? [], spec.parts, (x) => line(spec, x)),
    cities: texts(v.cities ?? [], spec.parts, (x) => line(spec, x), fold),
    postcodes: texts(v.postcodes ?? [], spec.parts, postcode),
  };
  return {
    id: id(v.id),
    countries,
    ...Object.fromEntries(Object.entries(parts).filter(([, all]) => all.length)),
    methods: Object.fromEntries(Object.entries(methods).map(([m, t]) => [id(m), terms(spec, t)])),
  };
}
function payment(spec: { areas: number; amount: number; first: number[] }, value: unknown): ShopPayment {
  const v = known(value, ['id'], ['provider', 'areas', 'upTo', 'first']);
  const way = methodsJson.methods.find((m) => m.id === v.id);
  const provider = connected.find((m) => m.id === v.id)?.provider;
  if (!way || (v.provider ?? undefined) !== provider || (way.online && !provider)) return refuse();
  const areas = v.areas == null ? undefined : texts(v.areas, spec.areas, id);
  if (areas && !areas.length) return refuse();
  const first = v.first == null ? undefined : (v.first as ShopPayment['first']);
  if (first !== undefined && (way.online || (first !== 'delivery' && !spec.first.includes(first)))) return refuse();
  return { id: way.id, ...(provider ? { provider } : {}), ...(areas ? { areas } : {}), ...(v.upTo == null ? {} : { upTo: whole(v.upTo, 1, spec.amount) }), ...(first === undefined ? {} : { first }) };
}

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
/** The API also checks that the zone is one of the shop's country. */
const ZONE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$/;
/** When the shop is open; null when it never is. */
function hours(spec: Times, value: unknown): ShopHours | null {
  const { days, zone } = known(value, ['days'], ['zone']);
  if (!Array.isArray(days) || days.length !== 7) return refuse();
  const week = days.map((day): Span[] => {
    if (!Array.isArray(day) || day.length > spec.spans) return refuse();
    const all = day.map((span): Span => {
      if (!Array.isArray(span) || span.length !== 2) return refuse();
      const [from, to] = span as unknown[];
      const right = typeof from === 'string' && typeof to === 'string' && TIME.test(from) && (to === '24:00' || TIME.test(to)) && from < to;
      return right ? [from, to] : refuse();
    });
    all.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    return all.some((span, i) => i > 0 && span[0] <= all[i - 1]![1]) ? refuse() : all;
  });
  if (zone != null && !(typeof zone === 'string' && ZONE.test(zone))) return refuse();
  return week.some((day) => day.length) ? { days: week, ...(zone == null ? {} : { zone: zone as string }) } : null;
}

function clean(spec: Spec, value: unknown): unknown {
  switch (spec.type) {
    case 'words':
      return words(spec, value);
    case 'line':
      return spec.words && typeof value === 'object' ? words(spec, value) : line(spec, value);
    case 'number':
      return whole(value, spec.min, spec.max);
    case 'choice':
      return spec.of.includes(value as string) ? value : refuse();
    case 'choices':
      return Array.isArray(value) && value.length && value.every((v) => spec.of.includes(v)) ? spec.of.filter((v) => value.includes(v)) : refuse();
    case 'lines':
    case 'rows': {
      if (!Array.isArray(value)) return refuse();
      const each = value.map((v) => (spec.type === 'lines' ? line(spec, v) : group(spec.fields, v))).filter(Boolean);
      return each.length > spec.most || each.length < ((spec.type === 'rows' && spec.least) || 0) ? refuse() : each;
    }
    case 'group':
      return group(spec.fields, value) ?? (spec.optional ? null : refuse());
    case 'order':
      return Array.isArray(value) && value.length && new Set(value).size === value.length && value.every((v) => spec.of.includes(v)) ? value : refuse();
    case 'department':
      return DEPARTMENTS.includes(value as string) ? value : refuse();
    case 'piece':
      return piece(value);
    case 'pieces': {
      const each = texts(value, spec.most, piece);
      const enough = each.length >= spec.least || (spec.orNone && !each.length);
      return !enough || each.length !== (value as unknown[]).length ? refuse() : each;
    }
    case 'photo':
      return photo(value);
    case 'colour':
      return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : refuse();
    case 'emblem':
      return emblem(spec, value);
    case 'areas':
      return several(spec.most, value, (v) => area(spec, v));
    case 'hours':
      return hours(spec, value);
    case 'methods':
      return several(spec.most, value, (v): DeliveryMethod => {
        const m = known(v, ['id', 'icon', 'label']);
        return { id: id(m.id), icon: spec.icons.includes(m.icon as string) ? (m.icon as string) : refuse(), label: words(spec, m.label)! };
      });
    case 'payments':
      return several(spec.most, value, (v) => payment(spec, v));
  }
}

/** The value as it is kept; undefined when it is not allowed. */
export function check<F extends Field>(field: F, value: unknown): Values[F] | undefined {
  try {
    const spec = specs[field] ?? refuse();
    if (value === null && 'optional' in spec && spec.optional) return null as Values[F];
    const kept = clean(spec, value);
    // An empty text is none at all.
    return (kept !== '' ? kept : 'required' in spec && spec.required ? undefined : null) as Values[F];
  } catch (e) {
    if (e === REFUSED) return undefined;
    throw e;
  }
}
/** Whether the settings go together: no area that is never reached, no way to pay in one that is gone, nothing asked first that cannot be paid online. */
export const fits = (v: Values, regionCodes?: Record<string, string[]>): boolean =>
  !areaProblems(v['shipping.areas'], v['shipping.methods'], regionCodes).length &&
  v['payments.methods'].every((p) => (p.areas ?? []).every((a) => v['shipping.areas'].some((x) => x.id === a))) &&
  (!v['payments.methods'].some((p) => p.first !== undefined) || v['payments.methods'].some((p) => p.provider));

/** Whether one text of the business's details could be saved. */
export const lineFits = (spec: { max: number; pattern?: string }, text: string) => {
  try {
    return line(spec, text) !== undefined;
  } catch {
    return false;
  }
};

export { same };
/** What the shop would be with the draft published. */
export const withDraft = (s: Settings): Values => ({ ...s.values, ...s.draft?.values }) as Values;
export const changedFields = (s: Settings): Field[] => FIELDS.filter((f) => s.draft && f in s.draft.values);
/** What to save to take one change back: with it, the changes that would not go without it. */
export function undoing(s: Settings, field: Field): Partial<Values> {
  const one = { [field]: s.values[field] } as Partial<Values>;
  if (!(SELLING as readonly Field[]).includes(field) || fits({ ...withDraft(s), ...one } as Values)) return one;
  return Object.fromEntries(SELLING.map((f) => [f, s.values[f]])) as Partial<Values>;
}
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
  if (value == null) return t(field === 'shop.emblem' ? 'settings.brand.source.drawn' : 'settings.nothing');
  const list = (all: string[]) => new Intl.ListFormat(intl).format(all);
  switch (specs[field]!.type) {
    case 'words':
      return l(value as Localized);
    case 'line':
      return value as string;
    case 'colour': {
      const ready = settingsJson.fields['shop.themeSeed'].shades.find((x) => x.hex === value);
      return ready ? t(`settings.brand.shade.${ready.id}`) : (value as string);
    }
    case 'emblem': {
      const e = value as Emblem;
      const frame = t(`settings.brand.frame.${e.frame}`);
      return 'letters' in e ? t('settings.brand.short.letters', { letters: e.letters, frame }) : t('settings.brand.short.photo', { frame });
    }
    case 'group':
      return field === 'shop.place' ? t(`settings.place.${(value as ShopPlace).visits}`) : (value as Business).name;
    case 'hours':
      return t('settings.count.days', { count: (value as ShopHours).days.filter((d) => d.length).length });
    case 'number':
      return t('return.period.days', { count: value as number });
    case 'areas':
      return t('settings.count.areas', { count: (value as DeliveryArea[]).length });
    case 'methods':
      return list((value as DeliveryMethod[]).map((m) => l(m.label)));
    case 'payments':
      return list((value as ShopPayment[]).map((p) => l(methodsJson.methods.find((m) => m.id === p.id)!.label)));
    case 'choices':
      return list((value as string[]).map((v) => t(`settings.${field}.${v}`)));
    default:
      return t(`settings.${field}.${value as string}`);
  }
}
