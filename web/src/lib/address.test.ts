import { describe, expect, it } from 'vitest';
import { getExampleNumber, type CountryCode } from 'libphonenumber-js/max';
import examples from 'libphonenumber-js/mobile/examples';
import cases from './address.cases.json';
import subdivisions from '@/data/address/subdivisions.json';
import en from '@/i18n/en.json';
import { addressFields, addressFormat, addressLines, addressProblems, cleanAddress, isAddress, isComplete, parsePhone, parsePostcode, type Address } from '@/lib/address';
import { COUNTRIES } from '@/lib/market';

/** A made-up address with everything a country requires, and nothing else unless asked. */
function sample(country: string, all = false): Address {
  const a: Address = { name: 'Test Person', country };
  for (const { field, required } of addressFields(country)) {
    if (!required && !all) continue;
    const { postcode, phone } = addressFormat(country);
    if (field === 'postalCode') a.postalCode = postcode?.example ?? '12345';
    else if (field === 'phone') a.phone = phone?.example ?? '+237671234567';
    else a[field] = `My ${field}`;
  }
  return a;
}

describe('address rules', () => {
  it.each(cases.good)('keeps: $name', ({ address, clean, lines }) => {
    expect(addressProblems(address)).toEqual({});
    expect(cleanAddress(address)).toEqual(clean);
    expect(addressLines(cleanAddress(address))).toEqual(lines);
    // Saving what was saved changes nothing.
    expect(cleanAddress(cleanAddress(address))).toEqual(clean);
  });

  it.each(cases.bad)('refuses: $name', ({ address, problems }) => {
    expect(addressProblems(address)).toEqual(problems);
  });

  it('can be filled in for every country a shopper can pick', () => {
    for (const country of COUNTRIES) {
      expect(addressFields(country).length, country).toBeGreaterThan(2);
      for (const all of [false, true]) {
        const a = sample(country, all);
        expect(addressProblems(a), country).toEqual({});
        const text = addressLines(cleanAddress(a)).join('\n');
        // Everything given is on the label, with no leftover codes or stray punctuation.
        for (const [k, v] of Object.entries(a)) if (!['name', 'country', 'phone'].includes(k)) expect(text, country).toContain(k === 'postalCode' ? v.toUpperCase() : v);
        expect(text, country).not.toMatch(/%|undefined|^[\s,-]|[\s,-]$/m);
      }
    }
  });

  it('asks for a phone and a landmark wherever there are no postcodes to go by', () => {
    const required = (c: string) => addressFields(c).filter((f) => f.required).map((f) => f.field);
    for (const c of ['CM', 'CI', 'GH', 'UG', 'CD']) expect(required(c), c).toEqual(['city', 'district', 'landmark', 'phone']);
    for (const c of ['FR', 'US', 'JP', 'BR', 'ZA']) expect(required(c), c).not.toContain('phone');
    for (const c of ['FR', 'US', 'HK', 'IE']) expect(addressFields(c).map((f) => f.field), c).not.toContain('landmark');
  });

  it('has a name in the interface for whatever a country calls its fields', () => {
    for (const country of COUNTRIES)
      for (const [field, kind] of Object.entries(addressFormat(country).labels ?? {})) expect(en, country).toHaveProperty([`address.${field}.${kind}`]);
  });

  it('lists regions only for countries that write them', () => {
    for (const [country, list] of Object.entries(subdivisions.countries)) {
      expect(addressFields(country).map((f) => f.field), country).toContain('region');
      expect(new Set(list.map(([value]) => value)).size, country).toBe(list.length);
    }
  });

  it('asks for a phone number everywhere from someone it cannot reach another way', () => {
    for (const country of COUNTRIES) {
      expect(addressFields(country, true).find((f) => f.field === 'phone')?.required, country).toBe(true);
      const { phone: _, ...without } = sample(country, true);
      expect(addressProblems(without, true).phone, country).toBe('missing');
      expect(isComplete(sample(country, true), true), country).toBe(true);
    }
  });

  it('tells a saved address from anything else', () => {
    expect(isAddress({ name: 'A', country: 'CM' })).toBe(true);
    expect(isAddress({ name: 'A', country: 'Cameroon' })).toBe(false);
    expect(isAddress({ name: 'A', country: 'CM', city: 5 })).toBe(false);
    expect(isAddress(null)).toBe(false);
    // Kept before phones were asked for: shown, but to be completed.
    expect(isComplete({ name: 'A', country: 'CM', line1: 'Rue A', city: 'Douala', postalCode: '00237' })).toBe(false);
  });
});

describe('phone numbers', () => {
  it('reads every country as libphonenumber does, however the number is written', () => {
    let checked = 0;
    for (const country of COUNTRIES) {
      const number = getExampleNumber(country as CountryCode, examples);
      if (!number) continue;
      checked++;
      for (const written of [number.formatNational(), number.nationalNumber, number.formatInternational(), number.number, number.number.replace('+', '00')])
        expect(parsePhone(written, country), `${country} ${written}`).toBe(number.number);
    }
    expect(checked).toBeGreaterThan(230);
  });

  it('accepts the calling code without its plus', () => {
    expect(parsePhone('237 671 23 45 67', 'CM')).toBe('+237671234567');
  });

  it('knows numbers that change more than a digit at home', () => {
    expect(parsePhone('011 15-2345-6789', 'AR')).toBe('+5491123456789');
    expect(parsePhone('011 4345-6789', 'AR')).toBe('+541143456789');
    expect(parsePhone('464-1234', 'AG')).toBe('+12684641234');
  });

  it('refuses what cannot be a number', () => {
    for (const bad of ['', '12', '+999 123 456 789', '++237671234567', '671234567890123', 'abc']) expect(parsePhone(bad, 'CM'), bad).toBeNull();
  });
});

it('checks postcodes against the country', () => {
  expect(parsePostcode(' ec1y 8sy ', 'GB')).toBe('EC1Y 8SY');
  expect(parsePostcode('7500', 'FR')).toBeNull();
});
