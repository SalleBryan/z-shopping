// Changing where a shop delivers, how, and how it is paid (the Delivery page
// of the settings): what an area is called, where it goes in the list, what
// has to change with it, and what is different from before. An address belongs
// to the first area that covers it, so the order of the list is kept here and
// the shop never has to think about it.
import { addressFields } from '@/lib/address';
import { areaFor, countryAreas, fold, inCountry, isWholeCountry, type DeliveryArea, type DeliveryMethod, type DeliveryTerms, type Place } from '@/lib/delivery-areas';
import type { I18n } from '@/lib/i18n';
import { COUNTRIES, currencyFor, BASE_CURRENCY } from '@/lib/market';
import { paymentMethod, waysToPay, type ShopPayment } from '@/lib/payments';
import { fits, type Values } from '@/lib/settings';
import { shop } from '@/lib/shop';

/** Whole countries, some places in one, or everywhere no other area covers. */
export type AreaKind = 'countries' | 'part' | 'world';
export const areaKind = (area: DeliveryArea): AreaKind => (isWholeCountry(area) ? (area.countries === '*' ? 'world' : 'countries') : 'part');
/** Code and name of each country's regions (subdivisions.json). */
export type Regions = Record<string, string[][] | undefined>;

/** "A, B and 3 more". */
export function few(all: string[], { t, intl }: Pick<I18n, 't' | 'intl'>, most = 2): string {
  const list = new Intl.ListFormat(intl);
  return all.length <= most + 1 ? list.format(all) : list.format([...all.slice(0, most), t('areas.more', { count: all.length - most })]);
}
/** What an area is called: its places, since the shop never names it. */
export function areaName(area: DeliveryArea, i18n: Pick<I18n, 't' | 'intl' | 'country'>, regions: Regions = {}, most = 2): string {
  const { t, country } = i18n;
  if (areaKind(area) === 'world') return t('areas.world');
  const countries = few((area.countries === '*' ? [] : area.countries).map(country), i18n, most);
  if (areaKind(area) === 'countries') return countries;
  const names = (code: string) => (area.countries === '*' ? [] : area.countries).map((c) => regions[c]?.find((r) => r[0] === code)?.[1]).find(Boolean) ?? code;
  const places = [...(area.cities ?? []), ...(area.regions ?? []).map(names)];
  const codes = area.postcodes && t('areas.postcodesOf', { list: few(area.postcodes, i18n, 3) });
  return places.length ? few([...places, ...(codes ? [codes] : [])], i18n, most) : t('areas.partOf', { country: countries, part: codes ?? '' });
}

/** An id for something named just now, readable where it is kept, unlike the others. */
export function newId(name: string, taken: string[]): string {
  const base = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30).replace(/^-+|-+$/g, '') || 'new';
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (!taken.includes(id)) return id;
  }
}

const RANK: Record<AreaKind, number> = { part: 0, countries: 1, world: 2 };
/** The areas with this one added or changed: some places before their whole country, and that before everywhere else. */
export function placeArea(areas: DeliveryArea[], area: DeliveryArea): DeliveryArea[] {
  const at = areas.findIndex((a) => a.id === area.id);
  // A country is in one area of whole countries: the one it was put in last.
  const others = areas
    .filter((a) => a.id !== area.id)
    .map((a) => (areaKind(area) === 'countries' && areaKind(a) === 'countries' ? { ...a, countries: (a.countries as string[]).filter((c) => !area.countries.includes(c)) } : a));
  if (at >= 0 && areaKind(areas[at]!) === areaKind(area)) return [...others.slice(0, at), area, ...others.slice(at)];
  const next = others.findIndex((a) => RANK[areaKind(a)] > RANK[areaKind(area)]);
  return next < 0 ? [...others, area] : [...others.slice(0, next), area, ...others.slice(next)];
}
/** Which other area of whole countries has this one; `only` when it is all there is in it. */
export function ownerOf(country: string, areas: DeliveryArea[], except?: string) {
  const area = areas.find((a) => a.id !== except && areaKind(a) === 'countries' && a.countries.includes(country));
  return area && { area, only: area.countries.length === 1 };
}
/** Another area that has this city, region or beginning of a postcode of the same country. */
export const placeTaken = (part: 'cities' | 'regions' | 'postcodes', value: string, country: string, areas: DeliveryArea[], except?: string) =>
  areas.find((a) => a.id !== except && areaKind(a) === 'part' && inCountry(a, country) && a[part]?.some((x) => (part === 'cities' ? fold(x) === fold(value) : x === value)));

/** What to save for an area to go; undefined when the shop cannot do without it. Cash that was only taken there goes with it. */
export function withoutArea(values: Values, id: string): Partial<Values> | undefined {
  const payments = values['payments.methods'].flatMap((p) => {
    if (!p.areas) return [p];
    const areas = p.areas.filter((a) => a !== id);
    return areas.length ? [{ ...p, areas }] : [];
  });
  return sound(values, { 'shipping.areas': values['shipping.areas'].filter((a) => a.id !== id), ...(payments.length === values['payments.methods'].length && !values['payments.methods'].some((p) => p.areas?.includes(id)) ? {} : { 'payments.methods': payments }) });
}
/** What to save to stop delivering that way. */
export const withoutMethod = (values: Values, id: string): Partial<Values> | undefined =>
  sound(values, {
    'shipping.methods': values['shipping.methods'].filter((m) => m.id !== id),
    'shipping.areas': values['shipping.areas'].map((a) => ({ ...a, methods: Object.fromEntries(Object.entries(a.methods).filter(([m]) => m !== id)) })),
  });
/** The changes, when the shop still works with them. */
function sound(values: Values, changes: Partial<Values>): Partial<Values> | undefined {
  const next = { ...values, ...changes } as Values;
  return next['shipping.areas'].length && next['shipping.methods'].length && next['payments.methods'].length && fits(next) ? changes : undefined;
}

/** An address in an area, to try it: its first place, or a country it is the area of. */
export function exampleIn(area: DeliveryArea, areas: DeliveryArea[]): Place {
  const all = area.countries === '*' ? COUNTRIES : area.countries;
  const mine = all.filter((c) => areaFor({ country: c, city: '' }, areas)?.id === area.id);
  // For everywhere else, a country whose own money the shop's prices show in says more.
  const country = (area.countries === '*' ? mine.find((c) => currencyFor(c) !== BASE_CURRENCY) : undefined) ?? mine[0] ?? all[0]!;
  if (areaKind(area) !== 'part') return { country, city: '' };
  return area.cities ? { country, city: area.cities[0]! } : area.regions ? { country, city: '', region: area.regions[0]! } : { country, city: '', postalCode: area.postcodes![0]! };
}
/** What has to be asked besides the country to know the area, and whether its addresses have it. */
export function asksFor(country: string, areas: DeliveryArea[]): { city: boolean; region: boolean; postalCode: boolean } {
  const parts = areas.filter((a) => inCountry(a, country) && !isWholeCountry(a));
  return { city: parts.some((a) => a.cities), region: parts.some((a) => a.regions), postalCode: parts.some((a) => a.postcodes) };
}
export const writes = (country: string, field: 'region' | 'postalCode') => addressFields(country).some((f) => f.field === field);

/** What to try a basket of: half of what makes delivery free at home, or ten times what it costs there. */
export function firstBasket(areas: DeliveryArea[]): number {
  const terms = countryAreas(shop.country, areas).flatMap((a) => Object.values(a.methods));
  const free = Math.min(...terms.map((x) => x.freeOver ?? Infinity));
  return Number.isFinite(free) ? Math.max(1, Math.round(free / 2)) : Math.max(1, 10 * Math.min(...terms.map((x) => x.price), Infinity) || 100);
}

/** Working days until the quickest way there is sure to have come; undefined where the shop does not deliver. */
export const reach = (area: DeliveryArea): number | undefined => {
  const all = Object.values(area.methods).map((x) => x.days[1]);
  return all.length ? Math.min(...all) : undefined;
};
/** Rounded marks of days for a scale up to `most`: at most three, the last one at or past it. */
export function dayMarks(most: number): number[] {
  const STEPS = [1, 2, 3, 5, 7, 10, 14, 21, 30, 45, 60, 90, 120];
  const last = STEPS.findIndex((s) => s >= most);
  const end = last < 0 ? STEPS.length - 1 : last;
  return [...new Set([Math.max(0, end - 4), Math.max(0, end - 2), end])].map((i) => STEPS[i]!);
}

/** Whether cash can be taken anywhere in an area: only where the money of the place keeps its value in the shop's. */
export const cashWorks = (area: DeliveryArea): boolean =>
  (area.countries === '*' ? COUNTRIES.filter((c) => inCountry(area, c)) : area.countries).some((c) => waysToPay({ payer: c, receiver: c, area: area.id, cents: 100_00 }, [{ id: 'cash' }]).length > 0);
/** The countries the shop delivers to where people can pay that way. */
export const payersIn = (payment: ShopPayment, areas: DeliveryArea[]): string[] =>
  COUNTRIES.filter((c) => countryAreas(c, areas).some((a) => waysToPay({ payer: c, receiver: c, area: a.id, cents: 100_00 }, [{ id: payment.id, ...(payment.areas ? { areas: payment.areas } : {}) }]).length > 0));

const sameList = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** What is different, in one line for each thing; for what the shop is about to publish. */
export function whatChanged(field: string, before: unknown, after: unknown, methods: DeliveryMethod[], areas: DeliveryArea[], i18n: Pick<I18n, 't' | 'l' | 'intl' | 'country' | 'money'>, regions?: Regions): string[] | undefined {
  const { t, l, money } = i18n;
  const cash = (n: number) => money(String(n), shop.currency);
  const way = (id: string) => l(methods.find((m) => m.id === id)?.label) || id;
  const name = (a: DeliveryArea) => areaName(a, i18n, regions);
  const both = <T extends { id: string }>(one: (now: T, was: T) => string[], added: (x: T) => string, gone: (x: T) => string) => {
    const [was, now] = [before as T[], after as T[]];
    return [
      ...now.flatMap((x) => {
        const old = was.find((y) => y.id === x.id);
        return old ? (sameList(old, x) ? [] : one(x, old)) : [added(x)];
      }),
      ...was.filter((x) => !now.some((y) => y.id === x.id)).map(gone),
    ];
  };
  if (field === 'shipping.areas')
    return both<DeliveryArea>(
      (now, was) => {
        const say = (key: string, vars: Record<string, string | number> = {}) => t(`areas.change.${key}`, { area: name(now), ...vars });
        const places = (a: DeliveryArea) => [a.countries, a.except ?? [], a.cities ?? [], a.regions ?? [], a.postcodes ?? []];
        const lines = sameList(places(was), places(now)) ? [] : [say('places')];
        for (const id of new Set([...Object.keys(was.methods), ...Object.keys(now.methods)])) {
          const [a, b]: (DeliveryTerms | undefined)[] = [was.methods[id], now.methods[id]];
          if (!a || !b) lines.push(say(b ? 'on' : 'off', { way: way(id) }));
          else {
            if (a.price !== b.price) lines.push(say('price', { way: way(id), was: cash(a.price), now: cash(b.price) }));
            if (a.freeOver !== b.freeOver) lines.push(say(b.freeOver === undefined ? 'notFree' : 'free', { way: way(id), now: cash(b.freeOver ?? 0) }));
            if (!sameList(a.days, b.days)) lines.push(say('days', { way: way(id), from: b.days[0], to: b.days[1] }));
          }
        }
        return lines;
      },
      (a) => t('areas.change.added', { area: name(a) }),
      (a) => t('areas.change.gone', { area: name(a) }),
    );
  if (field === 'shipping.methods')
    return both<DeliveryMethod>(
      (now, was) => [t(l(now.label) === l(was.label) ? 'areas.change.look' : 'areas.change.named', { way: l(was.label), now: l(now.label) })],
      (m) => t('areas.change.added', { area: l(m.label) }),
      (m) => t('areas.change.gone', { area: l(m.label) }),
    );
  if (field === 'payments.methods') {
    const percent = (first: ShopPayment['first']) => (typeof first === 'number' ? new Intl.NumberFormat(i18n.intl, { style: 'percent' }).format(first / 100) : '');
    const named = (p: ShopPayment) => l(paymentMethod(p.id)?.label);
    const lines = both<ShopPayment>(
      (now, was) => [
        ...(sameList(now.areas, was.areas) ? [] : [now.areas ? t('areas.change.payIn', { way: named(now), list: few(now.areas.flatMap((id) => areas.filter((a) => a.id === id).map(name)), i18n) }) : t('areas.change.payAll', { way: named(now) })]),
        ...(now.upTo === was.upTo ? [] : [now.upTo ? t('areas.change.upTo', { way: named(now), now: cash(now.upTo) }) : t('areas.change.noLimit', { way: named(now) })]),
        ...(now.first === was.first ? [] : [t(now.first === undefined ? 'areas.change.askNothing' : now.first === 'delivery' ? 'areas.change.askDelivery' : 'areas.change.askShare', { way: named(now), share: percent(now.first) })]),
      ],
      (p) => t('areas.change.payOn', { way: named(p) }),
      (p) => t('areas.change.payOff', { way: named(p) }),
    );
    const order = (all: ShopPayment[], others: ShopPayment[]) => all.filter((x) => others.some((y) => y.id === x.id)).map((x) => x.id);
    const [was, now] = [before as ShopPayment[], after as ShopPayment[]];
    return sameList(order(was, now), order(now, was)) ? lines : [...lines, t('areas.change.first', { way: named(now[0]!) })];
  }
  return undefined;
}
