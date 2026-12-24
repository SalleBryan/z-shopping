// Server-rendered prices (<Price />, marked data-money) are written in the base currency. When the
// shopper's market uses another one, rewrite them, then reveal them (they stay
// hidden while html[data-pricing] is set, so the base currency never flashes).
//
// A price marked data-offer (a product id) also follows what the staff change
// after the page was built, and a card marked data-listed leaves the page when
// they hide its product (global.css). "offerschange" then tells the lists.
import { createI18n } from '@/lib/i18n';
import { BASE_CURRENCY, pageCurrency } from '@/lib/market';
import { $offers } from '@/stores/offers';

const root = document.documentElement;
const { price } = createI18n(root.lang);
const write = (el: HTMLElement) => {
  const amount = Number(el.dataset.money);
  if (Number.isFinite(amount)) el.textContent = price(amount);
};
if (pageCurrency() !== BASE_CURRENCY) document.querySelectorAll<HTMLElement>('[data-money]').forEach(write);
delete root.dataset.pricing;

$offers.subscribe((offers) => {
  let changed = false;
  for (const el of document.querySelectorAll<HTMLElement>('[data-offer]')) {
    const now = offers[el.dataset.offer!]?.price;
    if (now === undefined || String(now) === el.dataset.money) continue;
    el.dataset.money = String(now);
    el.setAttribute('value', String(now));
    write(el);
    changed = true;
  }
  for (const el of document.querySelectorAll<HTMLElement>('[data-listed]')) {
    const offer = offers[el.dataset.listed!];
    if (!offer || !!offer.hidden === 'off' in el.dataset) continue;
    el.toggleAttribute('data-off', !!offer.hidden);
    changed = true;
  }
  if (changed) document.dispatchEvent(new Event('offerschange'));
});
