// What every page of the console shares: who may open it, its headline, which
// also leads to the other pages of the person's role, and the account menu.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { currentVisit, type Visit } from '@/lib/console';
import { createI18n, type I18n } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { pagesFor, roleLabel, type ConsolePage, type WorkPlace } from '@/lib/staff';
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

/** The page's name, beside the names of the others this person can open; `children` is what can be done here. */
export function ConsoleHead({ page, can, i18n: { t, href }, children }: { page: ConsolePage; can: string[]; i18n: I18n; children?: ComponentChildren }) {
  const pages = pagesFor(can);
  const nav = useRef<HTMLElement>(null);
  // On a phone the names do not all fit: bring this page's into view.
  useEffect(() => {
    const here = nav.current?.querySelector<HTMLElement>('[aria-current=page]');
    if (here) nav.current!.scrollLeft = here.offsetLeft - (nav.current!.clientWidth - here.offsetWidth) / 2;
  }, []);
  return (
    <div class="grid grid-cols-[minmax(0,1fr)] items-center gap-3 sm:grid-cols-[auto_minmax(0,22rem)] sm:justify-between">
      <h1 class="sr-only">{t(pages.find((p) => p.id === page)?.label ?? '')}</h1>
      <nav ref={nav} aria-label={t('console.pages')} class="scroll-row relative -mx-1 overflow-x-auto px-1">
        <ul class="flex items-baseline gap-5 sm:gap-7">
          {pages.map((p) => (
            <li key={p.id} class="shrink-0">
              <a
                href={href(p.path)}
                aria-current={p.id === page ? 'page' : undefined}
                class="group relative block py-1 font-display text-headline-l leading-tight text-on-surface-variant/70 transition-colors duration-(--duration-effects) hover:text-on-surface aria-[current=page]:text-on-surface"
              >
                {t(p.label)}
                {pages.length > 1 && (
                  <span aria-hidden="true" class="absolute inset-x-0 bottom-0 h-0.5 origin-left scale-x-0 rounded-full bg-on-surface transition-[scale] duration-(--duration-spatial) ease-(--ease-spatial) group-aria-[current=page]:scale-x-100" />
                )}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      {children}
    </div>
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
        {me.shops.length > 1 && (
          <ul aria-label={t('console.shops')} class="border-t border-outline-variant/60 py-1.5">
            {me.shops.map((s) => (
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
