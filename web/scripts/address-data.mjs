// Builds src/data/address/{formats,subdivisions}.json: what an address and a
// phone number look like in every country, as a form the site and the order API
// both follow. Sources: Google's address data (the rules behind Chrome's and
// Android's address forms, CC BY 4.0) and libphonenumber's metadata, with our
// own delivery rules from src/data/address/rules.json applied on top.
//   pnpm address:data
import { readFileSync, writeFileSync } from 'node:fs';
import { Metadata, getExampleNumber } from 'libphonenumber-js/max';
import examples from 'libphonenumber-js/mobile/examples';
import metadata from 'libphonenumber-js/metadata.max.json';
import countryToCurrency from 'country-to-currency';

const DIR = new URL('../src/data/address/', import.meta.url);
const HOST = 'https://www.gstatic.com/chrome/autofill/libaddressinput/chromium-i18n/ssl-address/data';
// The same rules as compiled into Google's library, for the few countries its web copy lacks.
const LIBRARY = 'https://raw.githubusercontent.com/google/libaddressinput/master/common/src/main/java/com/google/i18n/addressinput/common/RegionDataConstants.java';

const rules = JSON.parse(readFileSync(new URL('rules.json', DIR), 'utf8'));
const markets = JSON.parse(readFileSync(new URL('../src/data/markets.json', import.meta.url), 'utf8'));
const countries = Object.keys(countryToCurrency).filter((c) => !markets.retired.includes(c)).sort();

const get = async (url) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) return res;
      if (res.status === 404) return null;
      throw new Error(`${res.status}`);
    } catch (error) {
      if (attempt === 3) throw new Error(`${url}: ${error.message}`);
    }
  }
};

const java = await (await get(LIBRARY)).text();
const fromLibrary = (code) => {
  const entry = java.match(new RegExp(`map\\.put\\(\\s*"${code}",\\s*((?:"(?:[^"\\\\]|\\\\.)*"[\\s+]*)+)\\)`));
  if (!entry) return {};
  return JSON.parse([...entry[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`)).join(''));
};

const source = {};
const queue = ['ZZ', ...countries];
await Promise.all(
  Array.from({ length: 12 }, async () => {
    for (let code; (code = queue.shift()); ) {
      const res = await get(`${HOST}/${code}`);
      source[code] = { ...(res ? await res.json() : fromLibrary(code)), ...rules.overrides[code] };
    }
  }),
);

const FIELD = { A: 'line1', D: 'district', C: 'city', S: 'region', Z: 'postalCode' };
const latin = (s) => /^[\p{Script=Latin}\p{N}\p{P}\p{Z}\p{S}\p{M}]+$/u.test(s);

/** States and the like, as [what is written on the parcel, its name]; in Latin letters, as the site's languages are. */
function subdivisions(data) {
  if (!data.sub_keys) return null;
  const [keys, names, lnames] = ['sub_keys', 'sub_names', 'sub_lnames'].map((k) => data[k]?.split('~'));
  const list = keys.map((key, i) => {
    const name = lnames?.[i] ?? (names && latin(names[i]) ? names[i] : key);
    return [latin(key) ? key : name, name];
  });
  if (!list.every(([value, name]) => latin(value) && latin(name))) return null;
  return list.sort((a, b) => a[1].localeCompare(b[1], 'en'));
}

function phone(code) {
  if (!metadata.countries[code]) return undefined;
  const plan = new Metadata(metadata);
  plan.selectNumberingPlan(code);
  // The library writes an unset rule as the number 0, not the digit "0".
  const trunk = plan.numberingPlan.nationalPrefix() || undefined;
  // Mobiles and landlines only: nobody takes delivery on a premium number.
  const lengths = [...new Set(['MOBILE', 'FIXED_LINE'].flatMap((type) => plan.type(type)?.possibleLengths() ?? []))].sort((a, b) => a - b);
  if (!lengths.length) lengths.push(...plan.possibleLengths());
  // Where dropping the first digit is not enough: Belarus's 8 0, Argentina's 15 for mobiles, the Caribbean's seven-digit numbers.
  const transform = String(plan.numberingPlan.nationalPrefixTransformRule() || '');
  const pattern = String(plan.numberingPlan.nationalPrefixForParsing() || '');
  const local = transform.includes('$') ? { local: { pattern, to: transform } } : pattern && pattern !== trunk && !pattern.includes('(') ? { local: { pattern, to: '' } } : {};
  return {
    code: plan.countryCallingCode(),
    ...(trunk ? { trunk } : {}),
    ...local,
    lengths,
    ...(examples[code] ? { example: getExampleNumber(code, examples).formatNational() } : {}),
  };
}

const formats = {};
const regions = {};
for (const code of countries) {
  const data = source[code];
  const fmt = (data.lfmt ?? data.fmt ?? source.ZZ.fmt).replace(/%[NOX]/g, '');
  const needs = data.require ?? source.ZZ.require;
  const has = (token) => fmt.includes(`%${token}`);
  const postcode = !has('Z') ? 'none' : needs.includes('Z') ? 'required' : 'optional';
  const byStreet = postcode === 'required' || rules.streetAddressed.includes(code);
  const byLandmark = !byStreet && postcode === 'none';
  const optional = (field, required) => (required ? field : `${field}?`);

  let fields;
  if (byStreet) {
    // In the order the country writes them.
    fields = [...fmt.matchAll(/%([ADCSZ])/g)].flatMap(([, token]) => {
      const field = optional(FIELD[token], needs.includes(token));
      return token === 'A' ? [field, 'line2?'] : [field];
    });
  } else {
    // From the widest area to the door, the way directions are given.
    fields = [
      ...(has('S') ? [optional('region', needs.includes('S'))] : []),
      ...(has('C') ? [optional('city', needs.includes('C'))] : []),
      optional('district', byLandmark && !(has('S') && needs.includes('S'))),
      ...(byLandmark ? ['landmark', 'line1?'] : ['line1', 'landmark?']),
      ...(has('Z') ? ['postalCode?'] : []),
    ];
  }

  // The lines of the label, without the ones for a name or a company.
  const lines = fmt.split('%n').map((l) => l.trim()).filter(Boolean);
  if (!byStreet) {
    lines.splice(lines.findIndex((l) => l.includes('%A')) + 1, 0, '%L');
    if (!has('D')) lines.splice(lines.indexOf('%L') + 1, 0, '%D');
  }

  const labels = {
    ...(fields.some((f) => f.startsWith('district')) ? { district: data.sublocality_name_type ?? (byStreet ? 'suburb' : 'quarter') } : {}),
    ...(data.locality_name_type ? { city: data.locality_name_type } : {}),
    ...(has('S') ? { region: data.state_name_type ?? source.ZZ.state_name_type } : {}),
    ...(data.zip_name_type ? { postalCode: data.zip_name_type } : {}),
  };
  const tel = phone(code);
  formats[code] = {
    fields: [...fields, byStreet ? 'phone?' : 'phone'],
    lines,
    ...(Object.keys(labels).length ? { labels } : {}),
    ...(has('Z') && data.zip ? { postcode: { pattern: data.zip, ...(data.zipex ? { example: data.zipex.split(',')[0] } : {}) } } : {}),
    ...(tel ? { phone: tel } : {}),
  };
  const list = has('S') && subdivisions(data);
  if (list) regions[code] = list;
}

const about = 'Generated by scripts/address-data.mjs; do not edit. Address data (c) Google, libaddressinput, CC BY 4.0. Phone data from libphonenumber, Apache 2.0.';
const write = (name, data) => {
  // One country a line, so a refresh shows which countries changed.
  const body = Object.entries(data).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
  writeFileSync(new URL(name, DIR), `{\n  "_about": ${JSON.stringify(about)},\n  "countries": {\n${body}\n  }\n}\n`);
  console.log(`${name}: ${Object.keys(data).length} countries`);
};
write('formats.json', formats);
write('subdivisions.json', regions);
