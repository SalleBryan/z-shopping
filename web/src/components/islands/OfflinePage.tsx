// There is no connection, and the page asked for is not on this device. It
// shows what can be opened all the same (the bag, the pages kept earlier), and
// opens the page by itself once the connection is back.
import { useStore } from '@nanostores/preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createI18n } from '@/lib/i18n';
import { $cart, $cartCount, $cartSubtotal } from '@/stores/cart';
import { $online } from '@/stores/connection';
import { $history } from '@/stores/history';
import { haptic, LoadingIndicator } from './fields';
import { Emblem, LABEL } from './stage';
import { SvgIcon } from './SvgIcon';

interface Department {
  path: string;
  label: string;
}
interface Entry {
  id: string;
  name: string;
  brandName: string;
  price: number;
  image: string;
  path: string;
}
const PIECES = 6;
/** How often it looks for the shop by itself: a phone can think it is connected all along. */
const LOOK_MS = 15_000;

/** Asks the shop itself, past everything that is kept. */
const reachable = async (online: boolean) => (import.meta.env.DEV && !online ? false : fetch(`/shop-status.json?${Date.now()}`, { cache: 'no-store' }).then((r) => r.ok, () => false));

/** The paths of the pages kept on this device, the last opened first. */
async function keptPaths(): Promise<string[]> {
  // The dev server keeps none: there, the products looked at stand for them.
  if (import.meta.env.DEV) return [...$history.get().map((v) => `/${document.documentElement.lang}/products/${v.id}/`), ...($history.get().length ? [`/${document.documentElement.lang}/`] : [])];
  if (typeof caches === 'undefined') return [];
  const keys = await (await caches.open('shop-pages')).keys();
  return keys.map((k) => new URL(k.url).pathname).reverse();
}

/** The phone and the shop, with a thread between them that has come apart, and joins again. */
const Thread = ({ joined }: { joined: boolean }) => (
  <div class="lux-apart" data-joined={joined || undefined} aria-hidden="true">
    <svg viewBox="0 0 320 132" class="absolute inset-0 size-full" fill="none">
      <g class="lux-apart-phone">
        <rect x="30" y="22" width="50" height="88" rx="11" class="lux-apart-body" />
        <path d="M49 30h12" class="lux-apart-line" />
        <path d="M44.500 62.500h21l1.800 24h-24.600z M49.500 62.500v-3a5.500 5.500 0 0 1 11 0v3" class="lux-apart-line" />
      </g>
      <path d="M88 66h44" pathLength="1" class="lux-apart-thread" data-side="phone" />
      <path d="M214 66h-44" pathLength="1" class="lux-apart-thread" data-side="shop" />
      <g class="lux-apart-beads">
        {[0, 1, 2].map((i) => (
          <circle key={i} cx={141 + i * 10} cy="66" r="2.600" style={{ animationDelay: `${i * 180}ms` }} />
        ))}
      </g>
      <circle cx="262" cy="66" r="44" class="lux-apart-halo" />
      <circle cx="262" cy="66" r="34" class="lux-apart-body" />
    </svg>
    <span class="lux-apart-shop">
      <Emblem id="offline-shop" class="size-full" />
    </span>
  </div>
);

export default function OfflinePage({ locale, departments }: { locale: string; departments: Department[] }) {
  const i18n = createI18n(locale);
  const { t, price, sum, href } = i18n;
  const online = useStore($online);
  const count = useStore($cartCount);
  const lines = useStore($cart);
  const subtotal = useStore($cartSubtotal);
  const [pieces, setPieces] = useState<Entry[]>();
  const [places, setPlaces] = useState<Department[]>([]);
  const [trying, setTrying] = useState(false);
  const [joined, setJoined] = useState(false);
  const [shake, setShake] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      const kept = await keptPaths().catch((): string[] => []);
      setPlaces([{ path: '/', label: t('connection.home') }, ...departments].filter((d) => kept.includes(href(d.path))));
      const entries: Entry[] = await fetch(href('/search-index.json')).then((r) => (r.ok ? (r.json() as Promise<Entry[]>) : []), () => []);
      setPieces(kept.flatMap((path) => entries.filter((e) => href(e.path) === path)).slice(0, PIECES));
    })();
    return () => window.clearTimeout(timer.current);
  }, []);

  const again = async () => {
    window.clearTimeout(timer.current);
    setTrying(true);
    if (await reachable(online)) return location.reload();
    timer.current = window.setTimeout(() => {
      setTrying(false);
      setJoined(false);
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
    }, 500);
  };
  useEffect(() => {
    // Opened on its own on the dev server, it stays to be looked at.
    if (import.meta.env.DEV) return;
    const look = window.setInterval(() => document.visibilityState === 'visible' && void reachable(true).then((there) => there && location.reload()), LOOK_MS);
    return () => window.clearInterval(look);
  }, []);
  // The page opens by itself; the thread is given the time to join. A phone that thought it was connected all along proves nothing.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    setJoined(online);
    if (!online) return;
    haptic([8, 40, 8]);
    timer.current = window.setTimeout(() => void again(), 900);
  }, [online]);

  const empty = count === 0 && pieces?.length === 0 && places.length === 0;
  return (
    <div class="mx-auto grid w-full max-w-5xl grid-cols-[minmax(0,1fr)] items-start gap-5 pt-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-7 lg:pt-6">
      <section class="lux-stats relative isolate flex animate-rise-in flex-col items-center gap-4 overflow-clip rounded-[1.75rem] px-5 py-6 text-center text-on-night sm:px-8">
        <Thread joined={joined} />
        <h1 class="font-display text-headline-l leading-tight text-balance max-sm:min-h-[2lh]">{t(joined ? 'connection.pageBack' : 'connection.pageAway')}</h1>
        <p class="max-w-md text-body-l text-balance text-on-night/80 max-sm:min-h-[2lh]">{t(joined ? 'connection.pageBackText' : 'connection.pageAwayText')}</p>
        <button key={shake} type="button" data-ripple onClick={() => void again()} aria-busy={trying} class={`state-layer press-morph mt-1 inline-flex h-13 items-center justify-center gap-2 rounded-full bg-on-night px-7 text-label-l font-medium tracking-[0.12em] text-night uppercase ${shake ? 'animate-field-shake' : ''}`}>
          {trying ? <LoadingIndicator class="size-5" /> : <SvgIcon name="refresh-rounded" class="size-5" />}
          {t(trying ? 'connection.trying' : 'connection.again')}
        </button>
        {shake > 0 && !trying && (
          <p role="status" class="animate-fade-in text-body-m text-on-night/80">
            {t('connection.stillOff')}
          </p>
        )}
      </section>

      <div class="flex min-w-0 flex-col gap-5">
        {empty && (
          <section class="lux-banner relative isolate flex animate-rise-in flex-col gap-2 overflow-clip rounded-[1.75rem] p-6 [animation-delay:100ms]">
            <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
            <SvgIcon name="bookmark-outline-rounded" class="size-7 text-brand" />
            <h2 class="font-display text-headline-s">{t('connection.nothing')}</h2>
            <p class="text-body-l text-on-surface-variant">{t('connection.nothingText')}</p>
          </section>
        )}
        {count > 0 && (
          <a href={href('/cart/')} data-ripple class="state-layer press-morph press-card group flex animate-rise-in items-center gap-4 border border-outline-variant/70 p-4 [animation-delay:100ms]">
            <span class="flex shrink-0 -space-x-5">
              {lines.slice(0, 2).map((x) => (
                <img key={`${x.id}${x.color}${x.size}`} src={x.image} alt="" class="size-14 rounded-full bg-surface-container object-cover ring-3 ring-surface" />
              ))}
            </span>
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="font-display text-title-l">{t('connection.bag')}</span>
              <span class="text-body-m text-on-surface-variant tabular-nums">
                {t('cart.pieces', { count })} · {sum(subtotal)}
              </span>
            </span>
            <SvgIcon name="arrow-forward-rounded" class="size-5 shrink-0 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-hover:translate-x-1" />
          </a>
        )}
        {(!!pieces?.length || places.length > 0) && (
          <section aria-labelledby="kept-title" class="flex animate-rise-in flex-col gap-3 [animation-delay:180ms]">
            <h2 id="kept-title" class={`${LABEL} px-1 text-on-surface-variant`}>
              {t('connection.keptPages')}
            </h2>
            {places.length > 0 && (
              <ul class="flex flex-wrap gap-2">
                {places.map((d) => (
                  <li key={d.path}>
                    <a href={href(d.path)} data-ripple class="state-layer press-morph inline-flex h-11 items-center rounded-full border border-outline-variant px-4 text-label-l font-medium">
                      {d.label}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {pieces?.map((p) => (
                <li key={p.id}>
                  <a href={href(p.path)} class="group flex flex-col gap-2 rounded-2xl outline-offset-4">
                    <span class="block aspect-square overflow-hidden rounded-2xl bg-surface-container">
                      <img src={p.image} alt="" class="size-full object-cover transition-transform duration-700 ease-(--ease-effects) group-hover:scale-105" />
                    </span>
                    <span class="flex flex-col px-1">
                      <span class="line-clamp-2 font-display text-title-m leading-snug">{p.name}</span>
                      <span class="text-body-m text-on-surface-variant tabular-nums">{price(p.price)}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
