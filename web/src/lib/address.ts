// Addresses, country by country: which fields to ask for, in what order and
// under what name, what makes them complete, and how they are written on a
// parcel. The rules are data (src/data/address/formats.json, built by
// scripts/address-data.mjs), and the order API checks addresses against the
// same file (infra/functions/address.py), so both always agree.
// src/lib/address.cases.json holds the examples both are tested with.
import formats from '@/data/address/formats.json';

export interface Address {
  name: string;
  country: string;
  line1?: string;
  line2?: string;
  /** Suburb, townland, quarter: the part of town. */
  district?: string;
  city?: string;
  /** State, province, emirate..., as written on a parcel (a code where the country uses codes). */
  region?: string;
  postalCode?: string;
  /** Something nearby a courier can ask for, where streets are not enough. */
  landmark?: string;
  /** International form: +237671234567. */
  phone?: string;
}

export type AddressField = keyof Address;
export type AddressPart = Exclude<AddressField, 'name' | 'country'>;
export type AddressProblem = 'missing' | 'unclear' | 'postcode' | 'phone';

interface PhoneRule {
  /** Country calling code. */
  code: string;
  /** The digit dialled first inside the country (0 in France), left out of the international form. */
  trunk?: string;
  /** Where the local form differs by more than that digit: what to replace at its start ("$1" is the first group). */
  local?: { pattern: string; to: string };
  /** How many digits follow the calling code. */
  lengths: number[];
  example?: string;
}

interface AddressFormat {
  /** Field names in order; a trailing "?" marks an optional one. */
  fields: string[];
  /** Lines of the label: %A street, %L landmark, %D district, %C city, %S region, %Z postcode. */
  lines: string[];
  /** What the country calls a field, as a message suffix (address.region.state). */
  labels?: Partial<Record<AddressPart, string>>;
  postcode?: { pattern: string; example?: string };
  phone?: PhoneRule;
}

const FORMATS = formats.countries as unknown as Record<string, AddressFormat>;
/** For a code with no rules of its own. */
const ANYWHERE: AddressFormat = { fields: ['line1', 'line2?', 'city', 'postalCode?', 'phone'], lines: ['%A', '%Z %C'] };

export const addressFormat = (country: string): AddressFormat => FORMATS[country] ?? ANYWHERE;

/** The fields a country's address has, in the order to ask for them. `reach`: a phone number is needed, wherever it goes. */
export const addressFields = (country: string, reach = false): { field: AddressPart; required: boolean }[] =>
  addressFormat(country).fields.map((f) => ({ field: f.replace('?', '') as AddressPart, required: !f.endsWith('?') || (reach && f === 'phone?') }));

const tidy = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

/**
 * What nobody could deliver to, though something was typed: a name or a city
 * without a letter, or a street of a single character. No more than that is
 * asked, since "3-4-1" is a street in Tokyo and "O" a name in Seoul.
 */
const unclear = (field: AddressField, value: string) =>
  field === 'name' || field === 'city' ? !/\p{L}/u.test(value) : field === 'line1' && (value.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2;

/** A postcode in capitals, or null when it is not one the country uses. None is all zeros. */
export function parsePostcode(value: string, country: string): string | null {
  const code = tidy(value).toUpperCase();
  const pattern = addressFormat(country).postcode?.pattern;
  return !/[^0\s-]/.test(code) || (pattern && !new RegExp(`^(?:${pattern})$`).test(code)) ? null : code;
}

const COUNTRIES_BY_CODE = new Map<string, PhoneRule[]>();
for (const { phone } of Object.values(FORMATS)) if (phone) COUNTRIES_BY_CODE.set(phone.code, [...(COUNTRIES_BY_CODE.get(phone.code) ?? []), phone]);

/** The digits after the calling code, or null when there are too few or too many. */
function nationalNumber(digits: string, { trunk, lengths }: PhoneRule): string | null {
  if (trunk && digits.startsWith(trunk) && lengths.includes(digits.length - trunk.length)) return digits.slice(trunk.length);
  return lengths.includes(digits.length) ? digits : null;
}

/** A number as dialled inside the country, without what is only dialled there. */
function fromLocal(digits: string, { local, lengths }: PhoneRule): string {
  const found = local && new RegExp(`^(?:${local.pattern})`).exec(digits);
  if (!found) return digits;
  const rest = digits.slice(found[0].length);
  const to = local.to.replace(/\$(\d)/g, (_, n: string) => found[Number(n)] ?? '');
  // The rule only applies when the group it keeps was there.
  const kept = /\$(\d)/.exec(local.to);
  const national = (kept && found[Number(kept[1])] === undefined ? '' : to) + rest;
  return lengths.includes(national.length) ? national : digits;
}

/**
 * A phone number in international form (+237671234567), or null when it cannot
 * be one. Written the local way it belongs to `country`; starting with + or 00
 * it can be from anywhere, since people have parcels sent to family abroad.
 */
export function parsePhone(value: string, country: string): string | null {
  const text = tidy(value);
  if (!/^\+?[\d\s().\-/\u2010-\u2015]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  const abroad = text.startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2) : null;

  const withCode = (all: string): string | null => {
    for (let n = 1; n <= 3; n++) {
      const rules = COUNTRIES_BY_CODE.get(all.slice(0, n));
      if (!rules) continue;
      for (const rule of rules) {
        const national = nationalNumber(all.slice(n), rule);
        if (national) return `+${rule.code}${national}`;
      }
      return null;
    }
    return null;
  };

  if (abroad !== null) return withCode(abroad);
  const rule = addressFormat(country).phone;
  if (!rule) return null;
  const national = nationalNumber(fromLocal(digits, rule), rule);
  if (national) return `+${rule.code}${national}`;
  // The calling code typed without its +.
  return digits.startsWith(rule.code) ? withCode(digits) : null;
}

/** What still has to be put right, field by field; empty when the address can be delivered to. */
export function addressProblems(a: Address, reach = false): Partial<Record<AddressField, AddressProblem>> {
  const problems: Partial<Record<AddressField, AddressProblem>> = {};
  if (!tidy(a.name)) problems.name = 'missing';
  else if (unclear('name', tidy(a.name))) problems.name = 'unclear';
  for (const { field, required } of addressFields(a.country, reach)) {
    const value = tidy(a[field]);
    if (!value) {
      if (required) problems[field] = 'missing';
    } else if (field === 'postalCode' && parsePostcode(value, a.country) === null) problems.postalCode = 'postcode';
    else if (field === 'phone' && parsePhone(value, a.country) === null) problems.phone = 'phone';
    else if (unclear(field, value)) problems[field] = 'unclear';
  }
  return problems;
}

export const isComplete = (a: Address | undefined, reach = false): a is Address => !!a && Object.keys(addressProblems(a, reach)).length === 0;

/** The address as it is kept: only what its country uses, tidied, with the phone in international form. */
export function cleanAddress(a: Address): Address {
  const clean: Address = { name: tidy(a.name), country: a.country };
  for (const { field } of addressFields(a.country)) {
    const value = tidy(a[field]);
    if (!value) continue;
    clean[field] = (field === 'postalCode' ? parsePostcode(value, a.country) : field === 'phone' ? parsePhone(value, a.country) : value) ?? value;
  }
  return clean;
}

/** Where to deliver, line by line as the country writes it, without the name and the country. */
export function addressLines(a: Address): string[] {
  const values: Record<string, string> = { L: tidy(a.landmark), D: tidy(a.district), C: tidy(a.city), S: tidy(a.region), Z: tidy(a.postalCode) };
  return addressFormat(a.country).lines.flatMap((line) => {
    // An address kept before its country's rules changed may have more than they ask for.
    const street = [a.line1, a.line2].map(tidy).filter(Boolean);
    const written = line
      // A prefix (MC-98000) belongs to the postcode, and goes when there is none.
      .replace(/(%[ALDCS])?[^\s%]*%Z/g, (m, before = '') => (values.Z ? m : before))
      .replace(/%([ALDCSZ])/g, (_, k: string) => (k === 'A' ? street.join('\n') : values[k]!));
    return written.split('\n').map((l) => l.replace(/\s+/g, ' ').replace(/^[\s,\-/]+|[\s,\-/]+$/g, '')).filter(Boolean);
  });
}

/** A saved address of any age: enough to show it; isComplete() says whether it can be used as it is. */
export const isAddress = (value: unknown): value is Address => {
  if (!value || typeof value !== 'object') return false;
  const a = value as Record<string, unknown>;
  return typeof a.name === 'string' && typeof a.country === 'string' && /^[A-Z]{2}$/.test(a.country) && Object.values(a).every((v) => v === undefined || typeof v === 'string');
};
