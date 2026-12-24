// Where the shop delivers, how, for how much and how fast: its shipping.json.
// An address belongs to the first area that covers it (a whole country, or
// only some regions, cities or postcodes of it), and that area's methods and
// prices apply. The order API prices from the same file
// (infra/functions/delivery.py); delivery-areas.cases.json holds the examples
// both are tested with.
import type { Address } from '@/lib/address';
import type { Localized } from '@/lib/i18n';
import { COUNTRIES, pageCountry } from '@/lib/market';
import { shop } from '@/lib/shop';
import shippingJson from '@shop/shipping.json';

export interface DeliveryMethod {
  id: string;
  icon: string;
  label: Localized;
}
/** What a method costs in an area, and the working days it takes. */
export interface DeliveryTerms {
  price: number;
  freeOver?: number;
  days: [number, number];
}
export interface DeliveryArea {
  id: string;
  countries: string[] | '*';
  /** Left out of "*". */
  except?: string[];
  /** Codes as an address keeps them (subdivisions.json). */
  regions?: string[];
  cities?: string[];
  /** Beginnings of postcodes. */
  postcodes?: string[];
  /** By method id; none means the shop does not deliver there. */
  methods: Record<string, DeliveryTerms>;
}
export interface DeliveryOption extends DeliveryTerms {
  method: DeliveryMethod;
  area: string;
  /** For the basket asked about: the price, or 0 from the free threshold. */
  cost: number;
}
export type Place = Pick<Address, 'country' | 'city' | 'region' | 'postalCode'>;

export const deliveryMethods = shippingJson.methods as DeliveryMethod[];
/** How an order is delivered, under the name it had that day; the shop may have stopped doing it since. */
export const orderMethod = (shipping?: { method: string; label?: Localized }): Localized | undefined => shipping?.label ?? deliveryMethods.find((m) => m.id === shipping?.method)?.label;
export const deliveryAreas = shippingJson.areas as unknown as DeliveryArea[];

/** Letters and digits only, so "yaounde" and "Yaoundé" are one city. */
export const fold = (s = '') => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export const inCountry = (area: DeliveryArea, country: string) =>
  !area.except?.includes(country) && (area.countries === '*' || area.countries.includes(country));
export const isWholeCountry = (area: DeliveryArea) => !area.regions && !area.cities && !area.postcodes;
const served = (area: DeliveryArea) => Object.keys(area.methods).length > 0;

function covers(area: DeliveryArea, to: Place): boolean {
  if (!inCountry(area, to.country)) return false;
  if (isWholeCountry(area)) return true;
  const postcode = (to.postalCode ?? '').replace(/\s/g, '').toUpperCase();
  return (
    (!!to.region && !!area.regions?.includes(to.region)) ||
    !!area.cities?.some((c) => fold(c) === fold(to.city)) ||
    (postcode !== '' && !!area.postcodes?.some((p) => postcode.startsWith(p)))
  );
}

/** The area an address is in, also when nothing is delivered there. */
export const areaFor = (to: Place, areas = deliveryAreas): DeliveryArea | undefined => areas.find((a) => covers(a, to));

/** Every way to deliver a basket of this value to an address; none when the shop does not go there. */
export function deliveryOptions(to: Place, subtotal: number, areas = deliveryAreas, methods = deliveryMethods): DeliveryOption[] {
  const area = areaFor(to, areas);
  if (!area) return [];
  return methods.flatMap((method) => {
    const terms = Object.hasOwn(area.methods, method.id) ? area.methods[method.id] : undefined;
    if (!terms) return [];
    return [{ ...terms, method, area: area.id, cost: terms.freeOver !== undefined && subtotal >= terms.freeOver ? 0 : terms.price }];
  });
}

/** The areas an address in this country can fall in: down to the first that takes the whole country. */
export function countryAreas(country: string, areas = deliveryAreas): DeliveryArea[] {
  const here = areas.filter((a) => inCountry(a, country));
  const whole = here.findIndex(isWholeCountry);
  return (whole < 0 ? here : here.slice(0, whole + 1)).filter(served);
}

/** What can be said before the address is known, or null when the shop does not deliver to the country. */
export function countryDelivery(country: string, areas = deliveryAreas, methods = deliveryMethods) {
  const here = countryAreas(country, areas);
  if (!here.length) return null;
  const terms = here.flatMap((a) => Object.values(a.methods));
  const range = (all: DeliveryTerms[]): [number, number] => [Math.min(...all.map((x) => x.days[0])), Math.max(...all.map((x) => x.days[1]))];
  // Promised only when it holds in every part of the country.
  const freeOver = Math.max(...here.map((a) => Math.min(...Object.values(a.methods).map((x) => x.freeOver ?? Infinity))));
  return {
    from: Math.min(...terms.map((x) => x.price)),
    days: range(terms),
    ...(Number.isFinite(freeOver) ? { freeOver } : {}),
    methods: methods.flatMap((method) => {
      const own = here.flatMap((a) => (Object.hasOwn(a.methods, method.id) ? [a.methods[method.id]!] : []));
      return own.length ? [{ method, from: Math.min(...own.map((x) => x.price)), days: range(own) }] : [];
    }),
  };
}

/** Cities with terms of their own in a country, to offer under the city field. */
export const namedCities = (country: string, areas = deliveryAreas): string[] => [...new Set(countryAreas(country, areas).flatMap((a) => a.cities ?? []))];

/** Whether every address in the country can be delivered to. */
export const coversCountry = (country: string, areas = deliveryAreas) => areas.some((a) => inCountry(a, country) && isWholeCountry(a) && served(a));

export const deliveryCountries: string[] = COUNTRIES.filter((c) => countryAreas(c).length > 0);

/** The country a new delivery address starts in: the shopper's own when the shop delivers there. */
export const deliveryCountry = (): string => [pageCountry(), shop.country].find((c) => deliveryCountries.includes(c)) ?? deliveryCountries[0]!;

/** What makes the areas unusable, for the build and the settings to refuse; regions are checked when there is a list of them. */
export function areaProblems(areas = deliveryAreas, methods = deliveryMethods, regionCodes?: Record<string, string[]>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  areas.forEach((area, i) => {
    const say = (what: string) => problems.push(`shipping.json: area "${area.id}" ${what}`);
    if (seen.has(area.id)) say('is there twice');
    seen.add(area.id);
    for (const id of Object.keys(area.methods)) if (!methods.some((m) => m.id === id)) say(`has an unknown method "${id}"`);
    if (area.countries !== '*') for (const c of area.countries) if (!COUNTRIES.includes(c)) say(`names an unknown country "${c}"`);
    // The first match wins, so an area below one that takes the whole of its countries is never used.
    const reached = COUNTRIES.filter((c) => inCountry(area, c) && !areas.slice(0, i).some((a) => inCountry(a, c) && isWholeCountry(a)));
    if (!reached.length) say('is never reached: an area above it already covers its countries');
    for (const code of (regionCodes && area.regions) ?? []) if (!reached.some((c) => regionCodes![c]?.includes(code))) say(`names an unknown region "${code}"`);
  });
  if (!countryAreas(shop.country, areas).length) problems.push(`shipping.json: no area delivers in ${shop.country}, the shop's own country`);
  return problems;
}
