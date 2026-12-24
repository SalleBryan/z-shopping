// What staff changed about the products in the local stand-in, for `astro dev`.
// It follows infra/functions/catalogue.py. The shop's own pages ask it as they
// ask the API, so a change shows there as after a real one.
import { AccountError } from '@/lib/account';
import { DEFAULT_LOCALE } from '@/lib/i18n';
import { rules, type ProductAction, type ShopProduct } from '@/lib/products';
import type { Offer } from '@/stores/offers';

export const CATALOGUE_KEY = 'shop:local-catalogue';
type Changed = Record<string, ShopProduct>;
const load = (): Changed => JSON.parse(localStorage.getItem(CATALOGUE_KEY) ?? '{}') as Changed;

/** The products the pages were built with, as the seed script loads them. */
const index = () => fetch(`/${DEFAULT_LOCALE}/search-index.json`).then((r) => r.json() as Promise<{ id: string; name: string; price: number; sizes: string[]; colors: string[] }[]>);

export async function catalogue() {
  const changed = load();
  return (await index()).map((p) => ({ ...p, price: changed[p.id]?.price ?? p.price }));
}
/** What the API says about products with their stock; only those someone changed, the pages have the others right. */
export function offers(ids: string[]): Record<string, Offer> {
  const changed = load();
  return Object.fromEntries(ids.flatMap((id) => (changed[id] ? [[id, { price: changed[id].price, ...(changed[id].hidden ? { hidden: true } : {}) }]] : [])));
}

export async function products(): Promise<ShopProduct[]> {
  const changed = load();
  return (await index()).map(({ id, price }) => changed[id] ?? { id, price, changes: [] });
}

export async function change(action: ProductAction, by: string): Promise<ShopProduct> {
  const p = (await products()).find((x) => x.id === action.id);
  if (!p) throw new AccountError('products.error.rejected');
  let line: Pick<ShopProduct['changes'][number], 'what' | 'was' | 'now'>;
  if (action.do === 'price') {
    const { price, was } = action;
    if (!Number.isInteger(price) || price < 1 || price > rules.maxPrice) throw new AccountError('products.error.rejected');
    if (was !== p.price) throw new AccountError('products.error.changed');
    if (price === was && p.priced) return p;
    line = price === was ? { what: 'confirm', now: price } : { what: 'price', was, now: price };
    Object.assign(p, { price, priced: true });
  } else {
    if (!!p.hidden === (action.do === 'hide')) return p;
    line = { what: action.do };
    if (action.do === 'hide') p.hidden = true;
    else delete p.hidden;
  }
  p.changes = [{ at: new Date().toISOString(), by, ...line }, ...p.changes].slice(0, rules.historySize);
  localStorage.setItem(CATALOGUE_KEY, JSON.stringify({ ...load(), [p.id]: p }));
  return p;
}
