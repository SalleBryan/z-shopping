// A link with ?promo=CODE opens the shop with that code in the bag, and says
// so at the bottom of the page. Loaded only when there is one in the address.
import { createI18n } from '@/lib/i18n';
import { givesText, promoProblem, promosOn } from '@/lib/promos';
import { addPromo } from '@/stores/promo';

const SHOWN_MS = 8000;
const url = new URL(location.href);
const code = url.searchParams.get('promo');
url.searchParams.delete('promo');
history.replaceState(history.state, '', url);

if (code && promosOn) {
  const i18n = createI18n(document.documentElement.lang);
  const { t, href, price } = i18n;
  const said = await addPromo(code).then(
    (promo) => ({ in: true, text: t('promo.arrived', { code: promo.code, what: givesText(promo, i18n, price) }) }),
    (e: unknown) => ({ in: false, text: promoProblem(e, i18n) }),
  );
  const box = document.createElement('div');
  box.className = 'pointer-events-none fixed inset-x-0 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-3';
  box.setAttribute('role', 'status');
  const bar = document.createElement('div');
  bar.className = 'pointer-events-auto flex max-w-lg animate-rise-in items-center gap-3 rounded-[1.75rem] bg-inverse-surface py-2.5 pr-3 pl-5 text-body-m text-inverse-on-surface shadow-[0_14px_30px_-12px_rgb(0_0_0/0.5)]';
  const text = document.createElement('span');
  text.className = 'min-w-0 py-1.5';
  text.textContent = said.text;
  bar.append(text);
  if (said.in && !document.querySelector('[data-bag]')) {
    const see = document.createElement('a');
    see.href = href('/cart/');
    see.dataset.ripple = '';
    see.className = 'state-layer press-morph inline-flex h-10 shrink-0 items-center rounded-full px-4 text-label-l font-medium text-inverse-primary';
    see.textContent = t('promo.seeBag');
    bar.append(see);
  }
  box.append(bar);
  document.body.append(box);
  setTimeout(() => box.remove(), SHOWN_MS);
}
export {};
