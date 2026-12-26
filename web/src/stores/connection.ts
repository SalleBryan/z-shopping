// Whether there is a connection, and whether pages are light, as the page
// knows them now. Browsers are sure when there is none, less so when there is
// one, so anything that needs the server still has to expect no answer.
import { atom } from 'nanostores';
import { SAVER_KEY, lightWidth, wantsLight } from '@/lib/connection';

/** Dev server only: ?net=off on any page (src/dev/persona-switch.ts) shows it without a connection. */
const cut = () => import.meta.env.DEV && typeof sessionStorage !== 'undefined' && sessionStorage.getItem('dev:net') === 'off';
const connected = () => typeof navigator === 'undefined' || (navigator.onLine !== false && !cut());

export const $online = atom(connected());
export const $saver = atom(typeof document !== 'undefined' && !!document.documentElement.dataset.saver);

if (typeof window !== 'undefined') for (const change of ['online', 'offline']) window.addEventListener(change, () => $online.set(connected()));

/** Photos that have not arrived yet get lighter; turned off, those that were made light are fetched whole. */
function photos(light: boolean) {
  const width = lightWidth(devicePixelRatio);
  for (const img of document.querySelectorAll<HTMLImageElement>('img[sizes]')) {
    if (!light && img.dataset.sizes) {
      img.sizes = img.dataset.sizes;
      delete img.dataset.sizes;
    } else if (light && !img.complete && !img.dataset.sizes && /vw|rem/.test(img.sizes)) {
      img.dataset.sizes = img.sizes;
      img.sizes = width;
    }
  }
}

/** Tells the service worker, which cannot read what the page keeps. */
export async function tellWorker() {
  if (import.meta.env.DEV || typeof caches === 'undefined') return;
  const said = await caches.open('shop-said').catch(() => undefined);
  await said?.put('/saver', new Response($saver.get() ? lightWidth(devicePixelRatio) : ''));
}

export function setSaver(on: boolean) {
  try {
    localStorage.setItem(SAVER_KEY, on ? 'on' : 'off');
  } catch {}
  const root = document.documentElement;
  if (on) root.dataset.saver = 'on';
  else delete root.dataset.saver;
  photos(on);
  $saver.set(on);
  void tellWorker();
}

/** Whether light pages were the phone's or the connection's idea, not the shopper's. */
export const lightByItself = () => document.documentElement.dataset.saver === 'auto' && wantsLight(null, (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection);
