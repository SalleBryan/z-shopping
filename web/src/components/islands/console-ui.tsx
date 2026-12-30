// What every page of the console shares: who may open it, its headline, which
// also leads to the other pages of the person's role, and the account menu.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { currentVisit, type Visit } from '@/lib/console';
import { staffLeft } from '@/lib/fresh-page';
import { createI18n, type I18n } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { consolePages, pagesFor, roleLabel, suspendedFor, under, type ConsolePage, type WorkPlace } from '@/lib/staff';
import { SvgIcon } from './SvgIcon';
import { Button, EmptyPage, EmptyPageLink, Notice, Spinner } from './ui';

export type Inside = Visit & { here: WorkPlace };
type Door = { state: 'wait' } | { state: 'in'; visit: Inside } | { state: 'off' } | { state: 'nobody' | 'role'; visit: Visit } | { state: 'failed'; error: string };

const signInPath = (href: I18n['href']) => href(`/admin/sign-in/?next=${encodeURIComponent(location.pathname + location.search)}`);

/** Lets the right people into a page: others are sent to sign in, or to the page their role has. */
export function useDoor(page: ConsolePage, { t, href }: I18n): [Door, (again?: boolean) => void] {
  const [door, setDoor] = useState<Door>({ state: 'wait' });
  const knock = (again = false) => {
    setDoor((now) => (now.state === 'in' ? now : { state: 'wait' }));
    currentVisit(again).then(
      (visit) => {
        if (visit === 'off') return setDoor({ state: 'off' });
        if (!visit || visit.me.twoStep) return location.replace(signInPath(href));
        const { here } = visit;
        if (!here) return setDoor({ state: 'nobody', visit });
        const pages = pagesFor(here.can);
        if (pages.some((p) => p.id === page)) return setDoor({ state: 'in', visit: { ...visit, here } });
        // The first page is where links lead, so it hands over to the one they have.
        if (page === 'orders' && pages[0]) return location.replace(href(pages[0].path));
        setDoor({ state: 'role', visit });
      },
      (e) => setDoor({ state: 'failed', error: t(e instanceof AccountError ? e.key : 'auth.error.generic') }),
    );
  };
  useEffect(() => knock(), []);
  return [door, knock];
}

async function leave(visit: Visit, href: I18n['href']) {
  await visit.api.accounts.signOut();
  staffLeft();
  location.assign(href('/admin/sign-in/'));
}

/** What someone sees who is not let in. */
export function Doorstep({ door, i18n: { t, href }, onRetry }: { door: Exclude<Door, { state: 'in' }>; i18n: I18n; onRetry: () => void }) {
  if (door.state === 'wait') return <Spinner label={t('common.loading')} />;
  if (door.state === 'off') return <Notice>{t('auth.unavailable')}</Notice>;
  if (door.state === 'failed')
    return (
      <div class="flex flex-col items-start gap-3 pt-4">
        <Notice tone="error">{door.error}</Notice>
        <Button type="button" variant="tonal" class="rounded-full" onClick={onRetry}>
          {t('courier.retry')}
        </Button>
      </div>
    );
  const first = pagesFor(door.visit.here?.can ?? [])[0];
  return (
    <EmptyPage icon="lock-outline-rounded" title={t(`console.${door.state}.title`)} text={t(`console.${door.state}.text`, { email: door.visit.me.email })}>
      {first && (
        <EmptyPageLink main href={href(first.path)}>
          {t(first.label)}
        </EmptyPageLink>
      )}
      <Button type="button" variant={first ? 'text' : 'inverse'} class="tracking-[0.16em] uppercase" onClick={() => void leave(door.visit, href)}>
        {t('console.other')}
      </Button>
    </EmptyPage>
  );
}

/** The layers of the masthead lean a little with the pointer, as in the sign-in showcase. */
function lean(e: PointerEvent & { currentTarget: HTMLElement }) {
  if (e.pointerType !== 'mouse') return;
  const box = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--px', (((e.clientX - box.left) / box.width) * 2 - 1).toFixed(3));
}

/** The pages of the console on a phone, under the thumb, where the masthead has no room for their names. */
export function ConsoleBar({ page, can, i18n: { t, href } }: { page: ConsolePage; can: string[]; i18n: I18n }) {
  const all = pagesFor(can).filter((p) => !under(p));
  const parent = under(consolePages.find((p) => p.id === page)!);
  // Five is what a narrow phone has room for; the platform's pages are also in the account menu.
  const pages = all.length > 5 ? all.filter((p) => !(p.needs as readonly string[]).includes('shops.view')) : all;
  if (pages.length < 2) return null;
  return (
    <nav aria-label={t('console.pages')} class="console-bar fixed inset-x-0 bottom-0 z-40 border-t border-outline-variant/60 bg-surface-container/95 px-1 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-xl sm:hidden print:hidden">
      <ul class="mx-auto flex max-w-md">
        {pages.map((p) => {
          const here = p.id === page || p.id === parent;
          return (
            <li key={p.id} class="min-w-0 flex-auto">
              <a href={href(p.path)} data-ripple aria-current={p.id === page ? 'page' : here ? 'true' : undefined} class={`state-layer flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl ${here ? 'text-on-surface' : 'text-on-surface-variant'}`}>
                <span class={`relative isolate grid h-8 place-items-center ${pages.length > 4 ? 'w-14' : 'w-16'}`}>
                  {here && <span aria-hidden="true" class="console-here absolute inset-0 -z-1 rounded-full bg-inverse-surface" />}
                  <SvgIcon name={here ? p.iconOn : p.icon} class={`size-6 ${here ? 'text-inverse-on-surface' : ''}`} />
                </span>
                <span class={`max-w-full truncate px-1.5 text-label-m ${here ? 'font-semibold' : 'font-medium'}`}>{t(p.label)}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Told to everyone who works in a shop the platform suspended: since when, why, and what still goes on. */
function SuspendedNotice({ i18n: { t, l, date } }: { i18n: I18n }) {
  const [held, setHeld] = useState<WorkPlace['suspended']>();
  useEffect(() => void currentVisit().then((v) => v && v !== 'off' && setHeld(v.here?.suspended), () => undefined), []);
  if (!held) return null;
  return (
    <section role="status" class="flex animate-rise-in items-start gap-3.5 rounded-[1.25rem] bg-inverse-surface p-4 text-inverse-on-surface sm:px-5">
      <SvgIcon name="door-front-outline-rounded" class="mt-0.5 size-6 shrink-0" />
      <div class="flex min-w-0 flex-col gap-1">
        <h2 class="text-title-m font-medium">{t('console.suspended', { date: date(held.since, true) })}</h2>
        <p class="text-body-m">{l(suspendedFor(held.why)?.text ?? '')}</p>
        <p class="text-body-m opacity-80">{t('console.suspended.text')}</p>
      </div>
    </section>
  );
}

/**
 * The masthead: the page's name beside the names of the others this person can
 * open, over the shop's own pieces in arches. `children` is what can be done
 * here. The panel is dark in both themes, so everything on it takes its dark colours.
 * On a phone it has this page's name only, and the others are in the bar below.
 */
export function ConsoleHead({ page, can, photos, i18n, children }: { page: ConsolePage; can: string[]; photos: string[]; i18n: I18n; children?: ComponentChildren }) {
  const { t, href } = i18n;
  const pages = pagesFor(can);
  /** On a tablet that many names take the whole width, with the photos under them, beside what can be done. */
  const full = pages.length > 4;
  /** On a laptop six names leave room for two photos beside what can be done, not for four. */
  const many = pages.length > 5 && !!children;
  /** Seven take the place of two photos on a wider screen as well, and without anything to do beside them, of all four on a small laptop. */
  const most = pages.length > 6;
  const nav = useRef<HTMLElement>(null);
  // The names may not all fit beside the photos: bring this page's into view,
  // again once their font is there and they have their real width.
  useEffect(() => {
    const row = nav.current;
    const here = row?.querySelector<HTMLElement>('[aria-current=page]');
    if (!row || !here) return;
    const watch = new ResizeObserver(() => (row.scrollLeft = here.offsetLeft - (row.clientWidth - here.offsetWidth) / 2));
    watch.observe(row);
    watch.observe(here);
    return () => watch.disconnect();
  }, []);
  return (
    <>
      <div
        onPointerMove={lean}
        onPointerLeave={(e) => e.currentTarget.style.setProperty('--px', '0')}
        class={`lux-stats lux-masthead relative isolate grid animate-rise-in grid-cols-[minmax(0,1fr)_auto] gap-x-6 overflow-clip rounded-[1.75rem] px-5 py-5 text-on-surface scheme-dark sm:px-7 sm:pt-3.5 sm:pb-3 ${!children ? '' : full ? `${many ? (most ? 'min-[76rem]:grid-cols-[minmax(0,1fr)_minmax(0,15.5rem)_auto]' : 'min-[76rem]:grid-cols-[minmax(0,1fr)_minmax(0,17rem)_auto]') : 'min-[76rem]:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] xl:grid-cols-[minmax(0,1fr)_minmax(0,18rem)_auto]'}` : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)_auto]'}`}
      >
        <span aria-hidden="true" class="lux-sheen" />
        <h1 class="col-start-1 row-start-2 pt-1 font-display text-headline-l leading-tight sm:sr-only">{t(pages.find((p) => p.id === page)?.label ?? '')}</h1>
        <p aria-hidden="true" class="flex items-center gap-3 self-center text-label-m tracking-[0.28em] text-brand uppercase">
          <span class="truncate">{shop.name}</span>
          <span class="lux-banner-rule h-px w-10 shrink-0 bg-current opacity-60 max-sm:hidden" />
        </p>
        <div aria-hidden="true" class={`row-span-2 flex items-end gap-2.5 self-end ${full ? (children ? 'sm:max-[76rem]:col-start-2 sm:max-[76rem]:row-span-1 sm:max-[76rem]:row-start-3 sm:-mb-3 min-[76rem]:col-start-3' : `sm:-mb-3 ${most ? 'sm:max-xl:hidden' : 'sm:max-lg:hidden'}`) : children ? 'sm:mb-0.5 lg:col-start-3 lg:-mb-3' : 'sm:-mb-3'}`}>
          {photos.map((src, i) => (
            <span key={src} class={`lux-arch max-xl:nth-[n+4]:hidden max-[24rem]:nth-[n+3]:hidden ${!many ? '' : most ? 'min-[76rem]:max-[104rem]:nth-[n+3]:hidden' : 'min-[76rem]:max-[90rem]:nth-[n+3]:hidden'}`} style={{ '--d': i }}>
              <img src={src} alt="" width={120} height={160} decoding="async" />
            </span>
          ))}
        </div>
        <nav ref={nav} aria-label={t('console.pages')} class={`scroll-row relative col-start-1 row-start-2 -mx-2 snap-none overflow-x-auto px-2 max-sm:hidden ${full ? (children ? 'sm:max-[76rem]:col-span-2' : most ? 'sm:max-xl:col-span-2' : 'sm:max-lg:col-span-2') : ''}`}>
          <ul class={`flex items-baseline ${full ? 'gap-7 sm:max-md:gap-5' : 'gap-7'}`}>
            {pages.map((p) => (
              <li key={p.id} class="shrink-0">
                <a
                  href={href(p.path)}
                  aria-current={p.id === page ? 'page' : undefined}
                  class="group relative block py-1.5 font-display text-headline-l leading-tight text-on-surface/60 transition-colors duration-(--duration-effects) hover:text-on-surface aria-[current=page]:text-on-surface"
                >
                  {t(p.label)}
                  {pages.length > 1 && (
                    <span aria-hidden="true" class={`absolute inset-x-0 bottom-0 h-0.5 origin-left rounded-full bg-brand ${p.id === page ? 'lux-step' : 'scale-x-0 opacity-60 transition-[scale] duration-(--duration-spatial) ease-(--ease-spatial) group-hover:scale-x-100 group-focus-visible:scale-x-100'}`} />
                  )}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {children && <div class={`grid pt-5 sm:pt-2 sm:pb-1 ${full ? 'max-sm:col-span-2 sm:max-[76rem]:row-start-3 sm:max-[76rem]:self-center min-[76rem]:col-start-2 min-[76rem]:row-span-2 min-[76rem]:row-start-1 min-[76rem]:items-center min-[76rem]:p-0' : 'col-span-2 lg:col-span-1 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:items-center lg:p-0'}`}>{children}</div>}
      </div>
      {page !== 'shops' && page !== 'updates' && <SuspendedNotice i18n={i18n} />}
      <ConsoleBar page={page} can={can} i18n={i18n} />
    </>
  );
}

/** Someone's first letter, where a shopper would have a photo. */
export const Monogram = ({ name, class: className = 'size-11 text-headline-s', quiet = false }: { name: string; class?: string; quiet?: boolean }) => (
  <span aria-hidden="true" class={`grid shrink-0 place-items-center rounded-full font-display leading-none ${quiet ? 'border border-dashed border-outline text-on-surface-variant' : 'bg-secondary-container text-on-secondary-container'} ${className}`}>
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

/** The header's account button in the console: who is working, where else they work, and the way out. */
export function StaffMenu({ locale }: { locale: string }) {
  const { t, l, href } = createI18n(locale);
  const [visit, setVisit] = useState<Visit>();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => void currentVisit().then((v) => v && v !== 'off' && setVisit(v), () => undefined), []);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => root.current?.contains(e.target as Node) || setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (setOpen(false), root.current?.querySelector('button')?.focus());
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => (document.removeEventListener('pointerdown', away), document.removeEventListener('keydown', key));
  }, [open]);
  if (!visit) return null;
  const { me, here } = visit;
  // The platform's people have every shop, and a page of their own for them.
  const every = here?.can.includes('shops.view');
  const shops = me.shops.filter((s) => s.id === shop.id || s.role !== 'platform');
  const item = 'state-layer flex min-h-12 w-full items-center gap-3 rounded-[10px] px-2.5 text-left text-label-l';
  return (
    <div ref={root} class="relative">
      <button type="button" data-ripple aria-haspopup="true" aria-expanded={open} aria-label={t('console.account')} data-tooltip={open ? undefined : t('console.account')} onClick={() => setOpen(!open)} class="state-layer press-morph grid size-10 place-items-center sm:size-11">
        <Monogram name={me.name || me.email} class="size-8 animate-pop-in text-title-m ring-1 ring-outline-variant" />
      </button>
      <div
        inert={!open}
        class={`absolute top-13 right-0 z-50 w-72 max-w-[calc(100vw-1.5rem)] origin-top-right rounded-lg bg-surface-container p-1.5 shadow-[0_4px_8px_3px_rgb(0_0_0/0.12),0_1px_3px_rgb(0_0_0/0.18)] transition-[opacity,scale,visibility] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open ? '' : 'invisible scale-90 opacity-0'}`}
      >
        <p class="flex flex-col px-2.5 pt-2 pb-3">
          <span class="text-title-m font-medium">{me.name}</span>
          <span class="truncate text-body-m text-on-surface-variant">{me.email}</span>
          {here && <span class="mt-1.5 w-fit rounded-full bg-secondary-container px-2.5 py-0.5 text-label-m font-medium text-on-secondary-container">{l(roleLabel(here.role))}</span>}
        </p>
        {(shops.length > 1 || every) && (
          <ul aria-label={t('console.shops')} class="border-t border-outline-variant/60 py-1.5">
            {shops.map((s) => (
              <li key={s.id}>
                <a href={s.id === shop.id ? href('/admin/') : `${s.url.replace(/\/$/, '')}/${locale}/admin/`} aria-current={s.id === shop.id ? 'true' : undefined} class={`${item} aria-[current=true]:bg-secondary-container`}>
                  <span class="flex min-w-0 flex-1 flex-col">
                    <span class="truncate">{s.name}</span>
                    <span class="text-label-m text-on-surface-variant">{l(roleLabel(s.role))}</span>
                  </span>
                  {s.id === shop.id && <SvgIcon name="check-rounded" class="size-5" />}
                </a>
              </li>
            ))}
            {every && (
              <li>
                <a href={href('/admin/shops/')} class={item}>
                  <SvgIcon name="storefront-outline-rounded" class="size-5" />
                  {t('shops.all')}
                </a>
                <a href={href('/admin/updates/')} class={item}>
                  <SvgIcon name="deployed-code-update-outline-rounded" class="size-5" />
                  {t('console.updates')}
                </a>
              </li>
            )}
          </ul>
        )}
        <div class="border-t border-outline-variant/60 pt-1.5">
          <button type="button" data-ripple class={item} onClick={() => void leave(visit, href)}>
            <SvgIcon name="logout-rounded" class="size-5" />
            {t('console.signOut')}
          </button>
        </div>
      </div>
    </div>
  );
}
