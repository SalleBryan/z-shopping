// The tiny script BaseLayout inlines in <head>, so the theme and the market
// (country and currency) are set before first paint. astro.config.mjs hashes
// the same string for the CSP, so both must come from here.
// Same rule as currencyFor() in src/lib/market.ts: only countries shown in a
// currency other than the shop's own are listed, which keeps the script small.
import countryToCurrency from 'country-to-currency';
import markets from '../data/markets.json' with { type: 'json' };
import ratesFile from '../data/rates.json' with { type: 'json' };
import zonesFile from '../data/timezones.json' with { type: 'json' };

const { rates } = ratesFile;
const { zones } = zonesFile;

/** Zones by region ("Africa": ",Abidjan=CI,Accra=GH,"), which is a third of the size of the plain list. */
const regions = {};
for (const [zone, country] of Object.entries(zones)) {
  const at = zone.indexOf('/');
  regions[zone.slice(0, at)] = `${regions[zone.slice(0, at)] ?? ','}${zone.slice(at + 1)}=${country},`;
}
export const zonesScript = `window.shopZones=${JSON.stringify(regions)};`;

/** @param {{ country: string, currency: string }} shop */
export function headInit(shop) {
  /** @type {Record<string, string>} */
  const shown = {};
  for (const [country, own] of Object.entries(countryToCurrency)) {
    const currency = /** @type {Record<string, string>} */ (markets.countries)[country] ?? own;
    if (currency !== shop.currency && currency in rates && !markets.retired.includes(country)) shown[country] = currency;
  }
  const data = JSON.stringify({ c: shown, f: shop.country, b: shop.currency });
  return `(function(d,M){try{var s=localStorage,t=s.getItem('shop:theme');if(t==='light'||t==='dark')d.dataset.theme=t;var c=s.getItem('shop:country'),K=/^[A-Z]{2}$/;if(!K.test(c||'')){var z=Intl.DateTimeFormat().resolvedOptions().timeZone||'',i=z.indexOf('/'),R=(window.shopZones||{})[z.slice(0,i)]||'',p=R.indexOf(','+z.slice(i+1)+'=');c=i>0&&p>=0?R.substr(p+z.length-i+1,2):'';var L=navigator.languages||[];for(i=0;i<L.length&&!c;i++){var r=(L[i].split('-')[1]||'').toUpperCase();if(K.test(r))c=r}c=c||M.f}var u=M.c[c]||M.b;d.dataset.country=c;d.dataset.currency=u;if(u!==M.b){d.dataset.pricing='pending';setTimeout(function(){delete d.dataset.pricing},3000)}}catch(e){}})(document.documentElement,${data})`;
}
