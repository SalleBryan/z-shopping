// The time zones of a country (src/data/timezones.json), for the pages to hand
// to their islands: the whole list is too long to send to a browser.
import zonesJson from '@/data/timezones.json';

/** Zones whose clocks show the same time all year. */
export interface ZoneGroup {
  /** What is kept in the settings. */
  id: string;
  /** The cities they are named after. */
  cities: string[];
}

const offset = (zone: string, at: number) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')!.value;
/** Some have been renamed since, and are listed twice; the browser knows the newer name. */
const current = (zone: string) => new Intl.DateTimeFormat('en-GB', { timeZone: zone }).resolvedOptions().timeZone;

/** The clocks a country has, the most common one first. One for most countries, so there is nothing to choose. */
export function zonesIn(country: string, year = new Date().getUTCFullYear()): ZoneGroup[] {
  const groups = new Map<string, string[]>();
  for (const [zone, of] of Object.entries(zonesJson.zones)) {
    if (of !== country) continue;
    // Months apart, so that places which change their clocks on other days are apart too.
    const key = [0, 2, 3, 6, 9, 10].map((month) => offset(zone, Date.UTC(year, month, 15))).join();
    groups.set(key, [...(groups.get(key) ?? []), zone]);
  }
  return [...groups.values()]
    .sort((a, b) => b.length - a.length)
    .map((zones) => ({ id: zones[0]!, cities: [...new Set(zones.filter((z) => current(z) === z || zones.length === 1).map((z) => z.split('/').at(-1)!.replaceAll('_', ' ')))] }));
}
