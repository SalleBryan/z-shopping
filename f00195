// The tiny script BaseLayout inlines in <head>, so the theme and the market
// (country and currency) are set before first paint. astro.config.mjs hashes
// the same string for the CSP, so both must come from here.
// Same rule as currencyFor() in src/lib/market.ts: only countries shown in a
// currency other than the base one are listed, which keeps the script small.
import countryToCurrency from 'country-to-currency';
import markets from '../data/markets.json' with { type: 'json' };
/** @type {Record<string, string>} */
const shown = {};
for (const [country, own] of Object.entries(countryToCurrency)) {
  const currency = /** @type {Record<string, string>} */ (markets.countries)[country] ?? own;
  if (currency !== markets.base && currency in markets.currencies && !markets.retired.includes(country)) shown[country] = currency;
}
const data = JSON.stringify({ c: shown, z: markets.timezones, f: markets.fallback, b: markets.base });

export const headInit = `(function(d,M){try{var s=localStorage,t=s.getItem('z-shopping:theme');if(t==='light'||t==='dark')d.dataset.theme=t;var c=s.getItem('z-shopping:country'),K=/^[A-Z]{2}$/;if(!K.test(c||'')){c=M.z[Intl.DateTimeFormat().resolvedOptions().timeZone];var L=navigator.languages||[];for(var i=0;i<L.length&&!c;i++){var r=(L[i].split('-')[1]||'').toUpperCase();if(K.test(r))c=r}c=c||M.f}var u=M.c[c]||M.b;d.dataset.country=c;d.dataset.currency=u;if(u!==M.b){d.dataset.pricing='pending';setTimeout(function(){delete d.dataset.pricing},3000)}}catch(e){}})(document.documentElement,${data})`;
