// What a page does about its connection: the line under the masthead
// (ConnectionBar.astro), the data saver's switches and the service worker,
// which keeps pages for when there is no connection.
import rules from '@/data/connection.json';
import { haptic } from '@/components/islands/fields';
import { createI18n } from '@/lib/i18n';
import { refreshStockBadges } from '@/lib/stock-badges';
import { $online, $saver, lightByItself, setSaver, tellWorker } from '@/stores/connection';

type State = 'off' | 'back' | 'kept' | 'light';
const SEEN = 'shop:saver:seen';
const BACK_MS = 3200;
const root = document.documentElement;
const bar = document.querySelector<HTMLElement>('[data-connection]');
/** The page that stands in for one that could not be opened. */
const standIn = document.querySelector('[data-stand-in]') !== null;
let timer: number | undefined;

function show(state: State | undefined) {
  if (!bar) return;
  window.clearTimeout(timer);
  // Closed, it keeps its words until it is out of sight.
  if (state) for (const line of bar.querySelectorAll<HTMLElement>('[data-is]')) line.hidden = line.dataset.is !== state;
  bar.toggleAttribute('data-open', !!state);
  if (state) bar.dataset.state = state;
}

/** What to say when nothing just happened. */
const usual = (): State | undefined => {
  if (!$online.get()) return 'off';
  if (root.dataset.kept && !standIn) return 'kept';
  try {
    if (lightByItself() && !localStorage.getItem(SEEN)) return 'light';
  } catch {}
  return undefined;
};

const kept = Number(root.dataset.kept);
const title = bar?.querySelector<HTMLElement>('[data-is="kept"] [data-title]');
if (title && kept > 1) {
  const at = new Date(kept);
  const today = at.toDateString() === new Date().toDateString();
  title.textContent = title.textContent!.replace('{time}', new Intl.DateTimeFormat(createI18n(root.lang).intl, today ? { timeStyle: 'short' } : { day: 'numeric', month: 'long' }).format(at)).trim();
}

let was = $online.get();
if (!standIn) show(usual());
$online.listen((online) => {
  if (online === was) return;
  was = online;
  if (standIn) return;
  haptic(online ? [8, 40, 8] : 12);
  if (!online) return show('off');
  show('back');
  // Prices and what is left may have moved meanwhile.
  void refreshStockBadges();
  timer = window.setTimeout(() => show(usual()), BACK_MS);
});

const seen = () => {
  try {
    localStorage.setItem(SEEN, '1');
  } catch {}
};
bar?.addEventListener('click', (e) => {
  const does = (e.target as Element).closest<HTMLElement>('[data-does]')?.dataset.does;
  if (does === 'reload') location.reload();
  if (does === 'whole') setSaver(false);
  if (does === 'whole' || does === 'close') (seen(), show(undefined));
});

const switches = document.querySelectorAll<HTMLButtonElement>('[data-saver-switch]');
$saver.subscribe((on) => switches.forEach((b) => b.setAttribute('aria-checked', String(on))));
switches.forEach((b) =>
  b.addEventListener('click', () => {
    const on = !$saver.get();
    haptic(on ? [6, 30, 6] : 6);
    seen();
    setSaver(on);
    if (bar?.dataset.state === 'light') show(usual());
  }),
);

// The dev server has none: pages there have to be the newest.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void tellWorker();
  const start = async () => {
    if (!rules.worker && !(await navigator.serviceWorker.getRegistration())) return;
    await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined);
    // It was there before this page, or it still has to be told what the page shows.
    const photos = navigator.serviceWorker.controller ? undefined : [...document.images].filter((i) => i.complete && i.naturalWidth).map((i) => i.currentSrc);
    (await navigator.serviceWorker.ready).active?.postMessage({ keep: root.lang, photos });
  };
  // After the page itself, which matters more.
  if (document.readyState === 'complete') void start();
  else window.addEventListener('load', () => void start(), { once: true });
}
