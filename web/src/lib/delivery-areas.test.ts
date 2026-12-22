import { describe, expect, it } from 'vitest';
import examples from './delivery-areas.cases.json';
import { areaProblems, countryDelivery, coversCountry, deliveryAreas, deliveryCountries, deliveryMethods, deliveryOptions, namedCities, type DeliveryArea, type DeliveryMethod, type Place } from '@/lib/delivery-areas';
import { COUNTRIES } from '@/lib/market';
import { shop } from '@/lib/shop';

const areas = examples.rules.areas as unknown as DeliveryArea[];
const methods = examples.rules.methods as DeliveryMethod[];

describe('delivery areas', () => {
  it.each(examples.cases)('prices $why', ({ address, method, items, quote }) => {
    const option = deliveryOptions(address as Place, items, areas, methods).find((o) => o.method.id === method);
    expect(option ? [option.area, option.cost, option.days] : null).toEqual(quote);
  });

  it('sums up a country before the address is known', () => {
    expect(countryDelivery('CM', areas, methods)).toMatchObject({ from: 1500, days: [1, 4] });
    // Free delivery in the capital only is no promise for the whole country.
    expect(countryDelivery('CM', areas, methods)).not.toHaveProperty('freeOver');
    expect(countryDelivery('GB', areas, methods)).toMatchObject({ from: 9, days: [3, 5], freeOver: 150 });
    expect(countryDelivery('JP', areas, methods)).toMatchObject({ from: 35, days: [5, 10] });
    expect(countryDelivery('KP', areas, methods)).toBeNull();
    expect(namedCities('CM', areas)).toEqual(['Yaoundé', 'Mvog-Ada']);
    expect(coversCountry('CM', areas)).toBe(true);
    expect(coversCountry('CM', areas.slice(0, 1))).toBe(false);
  });

  it('refuses areas that could not work', () => {
    const area = (a: Partial<DeliveryArea>): DeliveryArea => ({ id: 'x', countries: ['FR'], methods: { home: { price: 1, days: [1, 2] } }, ...a });
    const wrong = (...list: DeliveryArea[]) => areaProblems(list, methods, { US: ['HI'] }).join('\n');
    expect(wrong(area({}))).toBe('');
    expect(wrong(area({}), area({ id: 'y', cities: ['Lyon'] }))).toMatch('"y" is never reached');
    expect(wrong(area({}), area({}))).toMatch('twice');
    expect(wrong(area({ methods: { drone: { price: 1, days: [1, 1] } } }))).toMatch('unknown method "drone"');
    expect(wrong(area({ countries: ['FR', 'XX'] }))).toMatch('unknown country "XX"');
    expect(wrong(area({}), area({ id: 'y', countries: ['US'], regions: ['HI', 'ZZ'] }))).toMatch('unknown region "ZZ"');
    expect(wrong(area({ countries: ['US'] }))).toMatch(`no area delivers in ${shop.country}`);
  });

  it('finds nothing wrong with this shop, which delivers wherever it says', () => {
    expect(areaProblems()).toEqual([]);
    expect(deliveryCountries).toContain(shop.country);
    for (const country of COUNTRIES) {
      const served = deliveryOptions({ country, city: 'Anywhere' }, 0, deliveryAreas, deliveryMethods).length > 0;
      if (coversCountry(country)) expect(served, country).toBe(true);
      if (!deliveryCountries.includes(country)) expect(served, country).toBe(false);
    }
  });
});
