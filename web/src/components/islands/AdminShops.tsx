// The platform's own page: every shop as a shopfront in its colour, how far it
// is, and the one thing to do next (the rules are in src/lib/shops.ts). It
// says nothing of a shop's orders, which only its owner can show.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { createI18n, type I18n } from '@/lib/i18n';
import { rank } from '@/lib/search';
import { shop } from '@/lib/shop';
import { daysAway, emblemOf, inOrder, inShopList, isOpen, nextFor, pageOf, shopLists, stages, type ShopFacts, type ShopList } from '@/lib/shops';
import { inviteDays, inviteEnds, quietDays, suspendedFor } from '@/lib/staff';
import { shadesOf } from '@/lib/theme.mjs';
import { ConsoleBar, ConsoleHead, Doorstep, useDoor, type Inside } from './console-ui';
import { Flag } from './country-picker';
import { SearchBar } from './fields';
import type { StatusIcons } from './orders-ui';
import { asked, EmptyShelf, PAGE, remember, TAG } from './product-list';
import { ShopPanel } from './ShopPanel';
import { useSeen } from './stage';
import { SvgIcon } from './SvgIcon';
import { Door } from './team-visuals';
import { Button, haptic, Notice, Segments, Spinner, ToolButton, useDone } from './ui';

type Icon = Parameters<typeof SvgIcon>[0]['name'];
const NEXT_ICONS: Record<ReturnType<typeof nextFor>['id'], Icon> = {
  suspended: 'door-front-outline-rounded',
  site: 'cloud-off-outline-rounded',
  owner: 'key-outline-rounded',
  again: 'schedule-send-outline-rounded',
  waiting: 'hourglass-empty-rounded',
  quiet: 'bedtime-outline-rounded',
  sale: 'sell-outline-rounded',
  open: 'storefront-outline-rounded',
};
const NEW_SHOP = 'pnpm shop:new';
const ACTION = 'state-layer press-morph inline-flex h-10 w-fit items-center gap-1.5 rounded-full px-4 text-label-l font-medium whitespace-nowrap';

/** The front of a shop: its colour, its emblem, and a door that opens once customers can come in. */
function Front({ facts: s, i18n: { t, country }, seen }: { facts: ShopFacts; i18n: I18n; seen: boolean }) {
  const shade = shadesOf(s.themeSeed);
  const open = isOpen(s);
  const state = t(s.suspended ? 'shops.door.suspended' : open ? 'shops.door.open' : 'shops.door.closed');
  return (
    <div class="lux-front relative isolate flex items-end gap-3.5 overflow-clip px-4 pt-5 text-white scheme-dark sm:px-5" style={{ backgroundImage: `radial-gradient(90% 120% at 85% 100%, ${shade(34, 36)}, transparent 70%), linear-gradient(115deg, ${shade(16, 13)}, ${shade(26, 23)})` }}>
      <span aria-hidden="true" class="lux-sheen" />
      <img src={emblemOf(s)} alt="" width={64} height={64} decoding="async" class="mb-4 size-16 shrink-0 self-center" />
      <div class="mb-4 flex min-w-0 flex-1 flex-col gap-1.5 self-center">
        <h2 class="font-display text-headline-s leading-tight wrap-anywhere">{s.name}</h2>
        <p class="flex items-center gap-2 text-body-m text-white/80">
          <span class="grid size-5 shrink-0 overflow-hidden rounded-full ring-1 ring-white/40">
            <Flag code={s.country} size="size-5" />
          </span>
          <span class="min-w-0">
            {country(s.country)}, {s.currency}
          </span>
        </p>
      </div>
      <span class="relative shrink-0 self-end" data-tooltip={state}>
        <span class="sr-only">{state}</span>
        <Door open={open && seen} class="h-19 w-12 rounded-b-none" />
      </span>
    </div>
  );
}

/** The steps to its first customer, and which are done. */
function Path({ facts: s, plan = true, i18n: { t } }: { facts: ShopFacts; plan?: boolean; i18n: I18n }) {
  const done = stages.filter((x) => x.done(s)).length;
  return (
    <div class="flex flex-col gap-2">
      <ol class="flex gap-1.5" aria-label={t('shops.progress', { done, all: stages.length })}>
        {stages.map((x, i) => (
          <li key={x.id} tabIndex={0} class="flex h-4 flex-1 items-center rounded-full" data-tooltip={`${t(`shops.stage.${x.id}`)}: ${t(x.done(s) ? 'shops.done' : 'shops.notYet')}`}>
            <span class="sr-only">{`${t(`shops.stage.${x.id}`)}: ${t(x.done(s) ? 'shops.done' : 'shops.notYet')}`}</span>
            <span class="h-1 w-full overflow-hidden rounded-full bg-outline-variant/60">{x.done(s) && <span class="lux-step block h-full rounded-full bg-brand" style={{ animationDelay: `${300 + i * 110}ms` }} />}</span>
          </li>
        ))}
      </ol>
      <p class="flex items-center justify-between gap-3 text-label-m text-on-surface-variant">
        <span aria-hidden="true">{t('shops.progress', { done, all: stages.length })}</span>
        {plan && <span class={`${TAG} shrink-0 border border-outline-variant text-on-surface`}>{t(`shops.plan.${s.plan}`)}</span>}
      </p>
    </div>
  );
}

/** What it needs now, from whom, and the way there. */
function Next({ facts: s, now, i18n, onAgain }: { facts: ShopFacts; now: Date; i18n: I18n; onAgain: () => Promise<boolean> }) {
  const { t, l, locale, href, ago, date } = i18n;
  const { id, ours } = nextFor(s, now);
  const [busy, setBusy] = useState(false);
  const [looked, flash] = useDone();
  const name = s.owner?.name ?? '';
  const ends = s.owner && inviteEnds(s.owner);
  const vars = { name, when: s.owner ? ago(s.owner.since) : '', date: ends ? date(ends.toISOString()) : '', count: id === 'quiet' ? daysAway(s, now)! : (s.products ?? 0), ...(s.suspended ? { date: date(s.suspended.since, true), why: l(suspendedFor(s.suspended.why)?.label ?? '') } : {}) };
  const text = t(id === 'waiting' && !ends ? 'shops.next.waiting.known' : `shops.next.${id}.text`, vars);
  const team = s.id === shop.id ? href('/admin/team/') : pageOf(s, locale, '/admin/team/');
  return (
    <div class={`flex items-start gap-3 rounded-[1.25rem] p-3.5 ${ours ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-low'}`}>
      <span aria-hidden="true" class={`grid size-10 shrink-0 place-items-center rounded-full ${ours ? 'bg-on-secondary-container text-secondary-container' : 'bg-surface-container-high text-on-surface-variant'}`}>
        <SvgIcon name={NEXT_ICONS[id]} class="size-5" />
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h3 class="text-title-m font-medium wrap-anywhere">{t(`shops.next.${id}`, vars)}</h3>
        <p class={`text-body-m ${ours ? '' : 'text-on-surface-variant'}`} data-tooltip={id === 'quiet' ? t('shops.next.quiet.why', { count: quietDays }) : undefined}>
          {text}
        </p>
        {(id === 'owner' || id === 'again') && (
          <a href={team} data-ripple class={`${ACTION} mt-1.5 bg-inverse-surface text-inverse-on-surface`}>
            {t(`shops.next.${id}.do`)}
          </a>
        )}
        {id === 'quiet' && (
          <a href={`mailto:${s.owner!.email}`} data-ripple class={`${ACTION} mt-1.5 bg-inverse-surface text-inverse-on-surface`}>
            <SvgIcon name="mail-outline-rounded" class="size-4.5" />
            {t('shops.next.quiet.do', vars)}
          </a>
        )}
        {id === 'site' && (
          <button
            type="button"
            data-ripple
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              if (await onAgain()) flash();
              setBusy(false);
              haptic(8);
            }}
            class={`${ACTION} mt-1.5 bg-inverse-surface text-inverse-on-surface disabled:opacity-70`}
          >
            <SvgIcon key={String(looked)} name={looked ? 'check-rounded' : 'refresh-rounded'} class={`size-4.5 ${busy ? 'animate-spin' : 'animate-pop-in'}`} />
            {t(looked ? 'shops.next.site.done' : 'shops.next.site.do')}
          </button>
        )}
      </div>
    </div>
  );
}

function ShopCard({ facts: s, now, index, i18n, onAgain, onOpen }: { facts: ShopFacts; now: Date; index: number; i18n: I18n; onAgain: () => Promise<boolean>; onOpen: () => void }) {
  const { t, locale, href, ago, date } = i18n;
  const [ref, seen] = useSeen();
  const mine = s.id === shop.id;
  const link = 'state-layer inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-label-l font-medium whitespace-nowrap';
  const away = mine ? {} : { target: '_blank', rel: 'noopener' };
  return (
    <li class="grid animate-rise-in" style={{ animationDelay: `${Math.min(index % PAGE, 8) * 50}ms` }}>
      <article ref={ref} class="flex min-w-0 flex-col overflow-clip rounded-[1.75rem] border border-outline-variant/60 bg-surface">
        <Front facts={s} i18n={i18n} seen={seen} />
        <div class="flex flex-1 flex-col gap-4 p-4 sm:p-5">
          <Path facts={s} i18n={i18n} />
          <Next facts={s} now={now} i18n={i18n} onAgain={onAgain} />
          {(mine || s.support || s.owner) && (
            <div class="mt-auto flex flex-col gap-2.5">
              <p class="flex flex-wrap gap-2 empty:hidden">
                {mine && <span class={`${TAG} bg-inverse-surface text-inverse-on-surface`}>{t('shops.here')}</span>}
                {s.support && (
                  <span class={`${TAG} bg-secondary-container text-on-secondary-container`} data-tooltip={t('shops.support.why')}>
                    <SvgIcon name="visibility-outline-rounded" class="size-4" />
                    {t('shops.support', { date: date(s.support) })}
                  </span>
                )}
              </p>
              {s.owner && (
                <p class="flex flex-col text-body-m text-on-surface-variant">
                  <span class="wrap-anywhere">{t('shops.owner', { name: s.owner.name })}</span>
                  <span>{s.seen ? t('shops.seen', { when: ago(s.seen) }) : t('shops.neverSeen')}</span>
                </p>
              )}
            </div>
          )}
        </div>
        <div class="flex gap-1 border-t border-outline-variant/60 p-2">
          <button type="button" data-ripple onClick={onOpen} class={`${link} bg-secondary-container text-on-secondary-container`} aria-label={t('shops.manage.of', { name: s.name })}>
            {t('shops.manage')}
          </button>
          <a href={mine ? href('/') : pageOf(s, locale, '/')} {...away} data-ripple class={link} aria-label={t('shops.site.of', { name: s.name })}>
            {t('shops.site')}
            {!mine && <SvgIcon name="open-in-new-rounded" class="size-4 opacity-70" />}
          </a>
        </div>
      </article>
    </li>
  );
}

/** The place the next shop will take, and how it comes there. */
function Plot({ only, index, i18n: { t } }: { only: boolean; index: number; i18n: I18n }) {
  return (
    <li class={`grid animate-rise-in ${only ? 'xl:col-span-2' : ''}`} style={{ animationDelay: `${Math.min(index % PAGE, 8) * 50}ms` }}>
      <section class="lux-banner relative isolate flex flex-col items-center justify-center gap-3 overflow-clip rounded-[1.75rem] px-5 py-8 text-center">
        <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
        <Door open={false} class="h-24 w-16" />
        <h2 class="font-display text-headline-s">{t(only ? 'shops.plot.first' : 'shops.plot')}</h2>
        <p class="max-w-sm text-body-m text-on-surface-variant">{t('shops.plot.text')}</p>
        <p class="flex max-w-full items-center gap-2 rounded-full border border-outline-variant bg-surface py-1 pr-1 pl-4">
          <code class="min-w-0 truncate text-body-m">{NEW_SHOP}</code>
          <ToolButton icon="content-copy-outline-rounded" label={t('shops.plot.copy')} doneLabel={t('shops.plot.copied')} onClick={() => navigator.clipboard.writeText(NEW_SHOP)} />
        </p>
      </section>
    </li>
  );
}

function ShopsPage({ visit: { api, here }, photos, icons, i18n, onLost }: { visit: Inside; photos: string[]; icons: StatusIcons; i18n: I18n; onLost: () => void }) {
  const { t, country, intl, locale } = i18n;
  const [shops, setShops] = useState<ShopFacts[]>();
  const [now, setNow] = useState(() => new Date());
  const [error, setError] = useState('');
  const [words, setWords] = useState('');
  const [many, setMany] = useState(PAGE);
  const [list, setList] = useState<ShopList>(() => shopLists.find((l) => l === asked().get('list')) ?? 'all');
  /** The shop being looked at, kept in the address; without one, all of them. */
  const [openId, setOpenId] = useState(() => asked().get('id'));
  const left = useRef(0);
  const came = useRef(false);
  const open = (id: string) => {
    left.current = scrollY;
    came.current = true;
    remember({ id }, 'push');
    setOpenId(id);
  };
  useEffect(() => {
    const back = () => setOpenId(asked().get('id'));
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  // A shop starts at its top; back in the list it is where it was left.
  useLayoutEffect(() => scrollTo({ top: openId ? 0 : left.current, behavior: 'instant' }), [openId]);
  const close = () => {
    if (came.current) return history.back();
    remember({ id: null }, 'replace');
    setOpenId(null);
  };

  const load = async () => {
    setError('');
    try {
      const all = await api.shops();
      setNow(new Date());
      setShops(all);
      return true;
    } catch (e) {
      const key = e instanceof AccountError ? e.key : 'auth.error.generic';
      if (['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(key)) onLost();
      setError(t(key));
      return false;
    }
  };
  useEffect(() => void load(), []);

  const query = words.trim();
  const sorted = useMemo(() => inOrder(shops ?? [], now, intl), [shops, now]);
  const shown = useMemo(
    () =>
      query
        ? rank(sorted.map((facts) => ({ id: facts.id, name: facts.name, brandName: facts.owner?.name ?? '', category: country(facts.country), subcategory: t(`shops.plan.${facts.plan}`), facts })), query, locale).map((r) => r.item.facts)
        : sorted.filter((s) => inShopList(s, list, now)),
    [sorted, query, list],
  );
  const go = (to: ShopList) => {
    setList(to);
    setWords('');
    setMany(PAGE);
    remember({ list: to === 'all' ? null : to }, 'replace');
  };
  const several = sorted.length > 1;
  const plot = !query && list === 'all' && shown.length <= many;

  if (openId && (shops || error))
    return (
      <>
        <ShopPanel
          key={openId}
          id={openId}
          first={shops?.find((s) => s.id === openId)}
          api={api}
          icons={icons}
          i18n={i18n}
          onBack={close}
          onFacts={(facts) => setShops((all) => all?.map((s) => (s.id === facts.id ? facts : s)))}
          next={(facts, again) => (
            <>
              {!isOpen(facts) && <Path facts={facts} plan={false} i18n={i18n} />}
              <Next facts={facts} now={now} i18n={i18n} onAgain={again} />
            </>
          )}
        />
        <ConsoleBar page="shops" can={here.can} i18n={i18n} />
      </>
    );
  return (
    <div class="flex flex-col gap-4 pt-4">
      <ConsoleHead page="shops" can={here.can} photos={photos} i18n={i18n}>
        {several && <SearchBar id="shop-search" size="compact" label={t('shops.search')} placeholder={t('shops.searchHint')} clearLabel={t('search.clear')} value={words} onInput={(x) => (setWords(x), setMany(PAGE))} />}
      </ConsoleHead>
      {error && <Notice tone="error">{error}</Notice>}
      {!shops && error && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => void load()}>
          {t('courier.retry')}
        </Button>
      )}
      {!shops && !error && <Spinner label={t('common.loading')} />}
      {shops && several && <Segments value={query ? ('' as ShopList) : list} label={t('shops.lists')} options={shopLists.map((id) => ({ id, label: t(`shops.list.${id}`), count: sorted.filter((s) => inShopList(s, id, now)).length }))} onChange={go} />}
      {shops && (shown.length > 0 || plot) && (
        <ul class="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2 xl:grid-cols-3" aria-label={query ? t('shops.found') : t(`shops.list.${list}`)}>
          {shown.slice(0, many).map((s, i) => (
            <ShopCard key={s.id} facts={s} now={now} index={i} i18n={i18n} onAgain={load} onOpen={() => open(s.id)} />
          ))}
          {plot && <Plot only={!several} index={shown.length} i18n={i18n} />}
        </ul>
      )}
      {shops && !shown.length && !plot && (
        <EmptyShelf
          icon={query ? 'search-off-rounded' : list === 'todo' ? 'check-rounded' : 'storefront-outline-rounded'}
          title={query ? t('shops.empty.query', { query }) : t(`shops.empty.${list}`)}
          text={t(query ? 'shops.empty.query.text' : `shops.empty.${list}.text`, { count: quietDays, days: inviteDays })}
          action={t(query ? 'search.clear' : 'shops.empty.all')}
          onAction={() => (query ? setWords('') : go('all'))}
        />
      )}
      {shown.length > many && (
        <Button type="button" variant="tonal" class="self-center rounded-full" onClick={() => setMany((n) => n + PAGE)}>
          {t('admin.more')}
        </Button>
      )}
    </div>
  );
}

export default function AdminShops({ locale, ...rest }: { locale: string; photos: string[]; icons: StatusIcons }) {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('shops', i18n);
  return door.state === 'in' ? <ShopsPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
