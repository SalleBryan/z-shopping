// The delivery address form. The country comes first because it decides the
// rest: which fields there are, their order, their names and which may be left
// out (src/lib/address.ts). Used at checkout and in the account.
import { useEffect, useRef, useState } from 'preact/hooks';
import { addressFields, addressFormat, addressLines, addressProblems, parsePhone, parsePostcode, type Address, type AddressField, type AddressPart } from '@/lib/address';
import type { I18n } from '@/lib/i18n';
import { coversCountry, deliveryCountries, deliveryCountry, namedCities } from '@/lib/delivery-areas';
import { pageCountry } from '@/lib/market';
import { CountryPicker } from './country-picker';
import { Field, haptic } from './fields';
import { SelectField } from './picker';

export type AddressErrors = Partial<Record<AddressField, string>>;

export const emptyAddress = (name = ''): Address => ({ name, country: deliveryCountry() });

/** An example that stays on one line. */
const whole = (example: string) => example.replace(/ /g, '\u00a0');

/** A phone number as it is written in a country, when one is known. */
export const phoneExample = (country: string): string | undefined => {
  const example = addressFormat(country).phone?.example;
  return example && whole(example);
};
export function phoneError(country: string, { t }: I18n): string {
  const example = phoneExample(country);
  return example ? t('address.phoneError', { example }) : t('address.phoneErrorPlain');
}

/** What is wrong with an address, in words, in the order of the form. */
export function addressErrors(a: Address, i18n: I18n, reach = false): AddressErrors {
  const { t } = i18n;
  const { postcode } = addressFormat(a.country);
  const words = {
    missing: t('checkout.required'),
    postcode: postcode?.example ? t('address.postcodeError', { example: whole(postcode.example) }) : t('address.postcodeErrorPlain'),
    phone: phoneError(a.country, i18n),
  };
  return Object.fromEntries(Object.entries(addressProblems(a, reach)).map(([field, problem]) => [field, problem === 'unclear' ? t(`address.unclear.${field}`) : words[problem]]));
}

/** The errors on show that still apply after an edit, so each one clears as soon as its field is right. */
export function remainingErrors(shown: AddressErrors, a: Address, i18n: I18n, reach = false): AddressErrors {
  const now = addressErrors(a, i18n, reach);
  return Object.fromEntries(Object.entries(shown).filter(([field, message]) => now[field as AddressField] === message));
}

/** An address to read on screen: the street lines, a landmark marked as one, and the country. */
export const addressText = (a: Address, { t, country }: I18n): string[] => [
  ...addressLines({ ...a, ...(a.landmark ? { landmark: t('address.near', { place: a.landmark }) } : {}) }),
  country(a.country),
];

/** States, provinces and the like, loaded only for a country that writes them. */
type Regions = Record<string, string[][] | undefined>;
let regions: Regions | undefined;
function useRegions(country: string): string[][] | undefined {
  const [loaded, setLoaded] = useState(regions);
  const wanted = addressFields(country).some((f) => f.field === 'region');
  useEffect(() => {
    if (!wanted || loaded) return;
    // Without the list the field is a plain text box, which works too.
    import('@/data/address/subdivisions.json').then((m) => setLoaded((regions = m.default.countries as Regions))).catch(() => {});
  }, [wanted]);
  return wanted ? loaded?.[country] : undefined;
}

const AUTOCOMPLETE: Record<AddressPart, string> = {
  line1: 'address-line1',
  line2: 'address-line2',
  district: 'address-level3',
  city: 'address-level2',
  region: 'address-level1',
  postalCode: 'postal-code',
  landmark: 'off',
  phone: 'tel',
};
/** Short values that sit two to a row on wider screens. */
const HALF: AddressPart[] = ['district', 'city', 'region', 'postalCode'];

/**
 * `onLeave` runs when a field loses focus (to check it then); change `shake`
 * to shake the fields that have errors. `reach`: a phone number is needed.
 */
export function AddressFields({
  i18n,
  value,
  onChange,
  errors = {},
  onLeave,
  shake = 0,
  reach = false,
}: {
  i18n: I18n;
  value: Address;
  onChange: (a: Address) => void;
  errors?: AddressErrors;
  onLeave?: (field: AddressField) => void;
  shake?: number;
  reach?: boolean;
}) {
  const { t, country } = i18n;
  const format = addressFormat(value.country);
  const fields = addressFields(value.country, reach);
  const regionList = useRegions(value.country);
  const set = (k: AddressField) => (v: string) => onChange({ ...value, [k]: v });
  // Another country is another address: a street in Paris must not end up on a
  // parcel for Douala. The person stays the same, and going back to a country
  // brings back what was typed for it.
  const typed = useRef<Record<string, Address>>({});
  const moveTo = (code: string) => {
    typed.current[value.country] = value;
    const phone = (value.phone && parsePhone(value.phone, value.country)) || value.phone;
    onChange({ ...typed.current[code], name: value.name, country: code, ...(phone ? { phone } : {}) });
  };
  const common = (k: AddressField) => ({ onBlur: onLeave && (() => onLeave(k)), error: errors[k], shake: errors[k] ? shake : 0 });

  const label = (field: AddressPart, required: boolean) => {
    const kind = format.labels?.[field] ?? (field === 'line1' && !required ? 'where' : undefined);
    const name = t(kind ? `address.${field}.${kind}` : `address.${field}`);
    return required ? name : t('address.optional', { label: name });
  };
  // A short field with no neighbour to share its row takes all of it.
  const full = (i: number): boolean => {
    if (!HALF.includes(fields[i]!.field)) return true;
    let run = i;
    while (run > 0 && HALF.includes(fields[run - 1]!.field)) run--;
    const next = fields[i + 1];
    return (i - run) % 2 === 0 && !(next && HALF.includes(next.field));
  };
  const home = pageCountry();
  // Cities with a delivery of their own, one tap away so their name is typed as the shop knows it.
  const cities = namedCities(value.country);
  const everywhere = coversCountry(value.country);

  return (
    <div class="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[repeat(2,minmax(0,1fr))]">
      <CountryPicker
        i18n={i18n}
        label={t('address.country')}
        value={value.country}
        onChange={moveTo}
        hint={deliveryCountries.includes(home) ? undefined : t('address.notDelivered', { country: country(home) })}
        codes={deliveryCountries}
        currencies={false}
      />
      <Field id="addr-name" label={t('address.name')} value={value.name} onInput={set('name')} autoComplete="name" required maxLength={200} {...common('name')} />
      {fields.map(({ field, required }, i) => {
        const props = { id: `addr-${field}`, label: label(field, required), value: value[field] ?? '', required, autoComplete: AUTOCOMPLETE[field], ...common(field) };
        return (
          <div key={field} class={full(i) ? 'sm:col-span-2' : ''}>
            {field === 'region' && regionList ? (
              <SelectField {...props} i18n={i18n} onChange={set('region')} placeholder={t('address.choose')} options={regionList.map(([code, name]) => ({ value: code!, label: name! }))} />
            ) : field === 'phone' ? (
              <Field
                {...props}
                onInput={set('phone')}
                type="tel"
                maxLength={30}
                valid={parsePhone(props.value, value.country) !== null}
                hint={format.phone?.example ? t('address.phoneHint', { example: whole(format.phone.example) }) : undefined}
              />
            ) : field === 'postalCode' ? (
              <Field {...props} onInput={set('postalCode')} maxLength={20} valid={!!format.postcode && props.value !== '' && parsePostcode(props.value, value.country) !== null} />
            ) : (
              <Field {...props} onInput={set(field)} maxLength={200} hint={field === 'landmark' ? t('address.landmarkHint') : undefined} />
            )}
            {field === 'city' && cities.length > 0 && (
              <div class="flex flex-wrap items-center gap-2 px-1 pt-2.5" role="group" aria-label={t(everywhere ? 'address.cities' : 'address.citiesOnly')}>
                <span class="text-body-s text-on-surface-variant">{t(everywhere ? 'address.cities' : 'address.citiesOnly')}</span>
                {cities.map((city) => (
                  <button
                    key={city}
                    type="button"
                    data-ripple
                    aria-pressed={value.city === city}
                    onClick={() => (set('city')(city), haptic(6))}
                    class={`state-layer press-morph inline-flex h-9 items-center rounded-full border px-3.5 text-label-l transition-colors duration-(--duration-effects) ${value.city === city ? 'border-inverse-surface bg-inverse-surface text-inverse-on-surface' : 'border-outline-variant text-on-surface'}`}
                  >
                    {city}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
