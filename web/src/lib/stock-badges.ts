// Pages are built with the stock of that moment. This corrects what they say
// about being sold out: every element with data-stock (a product id) and
// data-variants (how many colours and sizes it comes in) gets or loses
// data-sold-out, which the markup styles. The answer also has the prices of now
// and what is off sale, which src/scripts/prices.ts puts on the page.
import { allGone, fetchAvailability } from '@/lib/inventory';

export async function refreshStockBadges(root: ParentNode = document) {
  const marked = [...root.querySelectorAll<HTMLElement>('[data-stock]')];
  const offered = [...root.querySelectorAll<HTMLElement>('[data-listed], [data-offer]')].map((el) => el.dataset.listed ?? el.dataset.offer!);
  const live = await fetchAvailability([...new Set([...marked.map((el) => el.dataset.stock!), ...offered])]);
  if (!live) return;
  for (const el of marked) el.toggleAttribute('data-sold-out', allGone(live[el.dataset.stock!], Number(el.dataset.variants)));
}
