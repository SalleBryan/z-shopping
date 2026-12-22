// The tiny script BaseLayout inlines in <head>, so the theme and the market
// (country and currency) are set before first paint. astro.config.mjs hashes
// the same string for the CSP, so both must come from here.
// Same rule as currencyFor() in src/lib/market.ts: only countries shown in a
// currency other than the shop's own are listed, which keeps the script small.
import countryToCurrency from 'country-to-currency';
import markets from '../data/markets.json' with { type: 'json' };

/** @param {{ country: string, currency: string }} shop */
export function headInit(shop) {
  /** @type {Record<string, string>} */
  const shown = {};
  for (const [country, own] of Object.entries(countryToCurrency)) {
    const currency = /** @type {Record<string, string>} */ (markets.countries)[country] ?? own;
    if (currency !== shop.currency && currency in markets.currencies && !markets.retired.includes(country)) shown[country] = currency;
  }
  const data = JSON.stringify({ c: shown, z: markets.timezones, f: shop.country, b: shop.currency });
  return `(function(d,M){try{var s=localStorage,t=s.getItem('shop:theme');if(t==='light'||t==='dark')d.dataset.theme=t;var c=s.getItem('shop:country'),K=/^[A-Z]{2}$/;if(!K.test(c||'')){c=M.z[Intl.DateTimeFormat().resolvedOptions().timeZone];var L=navigator.languages||[];for(var i=0;i<L.length&&!c;i++){var r=(L[i].split('-')[1]||'').toUpperCase();if(K.test(r))c=r}c=c||M.f}var u=M.c[c]||M.b;d.dataset.country=c;d.dataset.currency=u;if(u!==M.b){d.dataset.pricing='pending';setTimeout(function(){delete d.dataset.pricing},3000)}}catch(e){}})(document.documentElement,${data})`;
}
