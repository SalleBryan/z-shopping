// Server-rendered prices (<Price />, marked data-money) are written in the base currency. When the
// shopper's market uses another one, rewrite them, then reveal them (they stay
// hidden while html[data-pricing] is set, so the base currency never flashes).
import { createI18n } from '@/lib/i18n';
import { BASE_CURRENCY, pageCurrency } from '@/lib/market';

const root = document.documentElement;
if (pageCurrency() !== BASE_CURRENCY) {
  const { price } = createI18n(root.lang);
  document.querySelectorAll<HTMLElement>('[data-money]').forEach((el) => {
    const amount = Number(el.dataset.money);
    if (Number.isFinite(amount)) el.textContent = price(amount);
  });
}
delete root.dataset.pricing;
