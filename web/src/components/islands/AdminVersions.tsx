// Bringing every shop to a new version of the platform, for the platform's
// people: tried on one shop, looked at there, then given to the others (the
// rules are in src/lib/versions.ts). It follows what is under way.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { backendMode } from '@/lib/backend';
import { createI18n, type I18n } from '@/lib/i18n';
import { rank } from '@/lib/search';
import { shop } from '@/lib/shop';
import { emblemOf, pageOf, type ShopFacts } from '@/lib/shops';
import { byName, canUpdate, gains, inVersionList, missing, planOf, rollout, standing, suggested, underWay, versionLists, versionName, type Release, type Rollout, type VersionList, type Versions, type VersionsAction } from '@/lib/versions';
import { ConsoleHead, Doorstep, useDoor, type Inside } from './console-ui';
import { SearchBar } from './fields';
import type { StatusIcons } from './orders-ui';
import { SelectField } from './picker';
import { EmptyShelf, PAGE, TAG } from './product-list';
import { Command } from './setup-ui';
import { Front } from './shop-visuals';
import { LABEL, useSeen } from './stage';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, haptic, Notice, Reveal, Segments, Spinner, useCountUp } from './ui';
import { Street, Way } from './version-visuals';

type Icon = Parameters<typeof SvgIcon>[0]['name'];
type State = ReturnType<typeof standing>;
const STATE_ICONS: Record<State, Icon> = {
  has: 'check-rounded',
  behind: 'deployed-code-update-outline-rounded',
  asked: 'hourglass-empty-rounded',
  working: 'sync-rounded',
  done: 'sync-rounded',
  held: 'pause-rounded',
  stuck: 'error-outline-rounded',
};
const UPDATE = 'pnpm shop:update';
/** How often updates that are under way are looked at. */
const LOOK_AGAIN = backendMode === 'local' ? 2_000 : 20_000;
type Act = (action: VersionsAction) => Promise<boolean>;

/** The three steps, and where the rollout is. */
function Path({ at, i18n: { t } }: { at: number; i18n: I18n }) {
  return (
    <ol class="grid grid-cols-3 gap-2" aria-label={t('updates.steps')}>
      {(['try', 'look', 'rest'] as const).map((s, i) => (
        <li key={s} class="flex min-w-0 flex-col gap-1.5" aria-current={i === at ? 'step' : undefined}>
          <span aria-hidden="true" class="h-1 overflow-hidden rounded-full bg-on-surface/15">
            {i <= at && <span key={String(i < at)} class={`lux-step block h-full rounded-full bg-brand ${i < at ? '' : 'w-1/2'}`} style={{ animationDelay: `${200 + i * 120}ms` }} />}
          </span>
          <span class={`text-label-m ${i === at ? 'font-semibold text-on-surface' : 'text-on-surface-variant'}`}>{t(`updates.step.${s}`)}</span>
        </li>
      ))}
    </ol>
  );
}
const STEP_OF: Record<Rollout['phase'], number> = { try: 0, trying: 0, stopped: 0, rest: 1, spreading: 2, halted: 2, left: 2, done: 3 };

/** The panel at the top: the street, how many have it, and the one thing to do next. */
function Rolling({ all, now, pick, onPick, onGo, act, busy, i18n }: { all: Versions; now: Rollout; pick?: string; onPick: (id: string) => void; onGo: (id: string) => void; act: Act; busy: boolean; i18n: I18n }) {
  const { t, locale, intl, href } = i18n;
  const to = all.releases[0]!.id;
  const { phase, has, at, trial, rest, stopped } = now;
  const count = useCountUp(has.length);
  const houses = useMemo(() => all.shops.filter((s) => !s.setup).sort((a, b) => a.name.localeCompare(b.name, intl)), [all.shops]);
  const best = suggested(all.shops, to, intl);
  const choices = houses.filter((s) => s.online && canUpdate(s, to));
  const chosen = choices.find((s) => s.id === pick) ?? best?.shop;
  /** The one to look at: where it was tried, or whichever has it. */
  const seen = has[0];
  const name = (trial ?? (phase === 'rest' ? seen : stopped[0]) ?? chosen)?.name ?? '';
  const others = rest.length;
  const line = phase === 'try' && chosen ? (chosen.id === best?.shop.id ? `updates.why.${best!.why}` : 'updates.why.own') : `updates.phase.${phase}.text`;
  const vars = { name, count: phase === 'spreading' ? at.length : phase === 'rest' || phase === 'halted' ? others : phase === 'left' ? stopped.length : phase === 'done' ? now.all : (chosen?.products ?? 0) };
  return (
    <section class="lux-stats lux-masthead relative isolate grid animate-rise-in grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-3 overflow-clip rounded-[1.75rem] px-5 pt-5 text-on-surface scheme-dark sm:px-7 lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]" aria-labelledby="rolling">
      <span aria-hidden="true" class="lux-sheen" />
      <div class="flex min-w-0 flex-col gap-4 lg:pb-6">
        <div class="flex flex-col gap-1">
          <p class={`${LABEL} text-brand`}>{t('updates.version', { version: versionName(to, i18n) })}</p>
          <h2 id="rolling" class="font-display text-headline-l leading-tight" aria-label={phase === 'done' ? t('updates.have.all') : t('updates.have', { count: has.length, all: now.all })}>
            {phase === 'done' ? t('updates.have.all') : t('updates.have', { count, all: now.all })}
          </h2>
        </div>
        {phase !== 'done' && <Path at={STEP_OF[phase]} i18n={i18n} />}
        <div key={phase} class="flex animate-fade-in flex-col gap-3.5" aria-live="polite">
          {phase === 'try' && all.byItself && choices.length > 1 && (
            <SelectField
              id="first"
              label={t('updates.first')}
              value={chosen?.id ?? ''}
              required
              options={choices.map((s) => ({ value: s.id, label: s.name, lead: <img src={emblemOf(s)} alt="" width={32} height={32} class="size-8 shrink-0" /> }))}
              onChange={onPick}
              i18n={i18n}
            />
          )}
          <p class="text-body-m text-on-surface-variant" data-tooltip={phase === 'try' && chosen && chosen.id === best?.shop.id ? t('updates.why') : undefined}>
            {phase === 'try' && !chosen ? t('updates.why.none') : t(line, vars)}
          </p>
          <div class="flex flex-wrap items-center gap-2 empty:hidden">
            {(phase === 'trying' || phase === 'spreading') && (
              <span class="inline-flex items-center gap-2 text-label-l font-medium text-brand">
                <SvgIcon name="sync-rounded" class="size-5 animate-[spin_3s_linear_infinite] motion-reduce:animate-none" />
                {t('updates.follows')}
              </span>
            )}
            {phase === 'try' && chosen && all.byItself && (
              <Button type="button" variant="inverse" class="rounded-full" busy={busy} onClick={() => void act({ do: 'update', shops: [chosen.id], to })}>
                {t('updates.try', { name: chosen.name })}
              </Button>
            )}
            {phase === 'rest' && seen && (
              <a href={seen.id === shop.id ? href('/') : pageOf(seen, locale, '/')} target="_blank" rel="noopener" data-ripple class="state-layer press-morph inline-flex h-12 items-center gap-2 rounded-full border border-outline px-5 text-label-l font-medium">
                {t('updates.look')}
                <SvgIcon name="open-in-new-rounded" class="size-4.5" />
              </a>
            )}
            {(phase === 'stopped' || phase === 'halted' || phase === 'left') && (
              <button type="button" data-ripple onClick={() => onGo((trial ?? stopped[0] ?? houses.find((s) => standing(s, to) !== 'has'))!.id)} class="state-layer press-morph inline-flex h-12 items-center rounded-full border border-outline px-5 text-label-l font-medium">
                {t('updates.see')}
              </button>
            )}
            {(phase === 'rest' || phase === 'halted') && all.byItself && (
              <Button type="button" variant="inverse" class="rounded-full" busy={busy} onClick={() => void act({ do: 'update', shops: rest.map((s) => s.id), to })}>
                {t('updates.others', { count: others })}
              </Button>
            )}
          </div>
          {!all.byItself && ((phase === 'try' && chosen) || phase === 'rest' || phase === 'halted') && <Command text={`${UPDATE} ${phase === 'try' ? chosen!.id : rest.map((s) => s.id).join(' ')}`} i18n={i18n} />}
        </div>
      </div>
      <div class="-mx-5 flex min-w-0 flex-col justify-end sm:-mx-7 lg:mx-0 lg:-mr-7">
        <Street shops={houses} to={to} at={phase === 'try' ? chosen?.id : (trial ?? stopped[0])?.id} onPick={(id) => (phase === 'try' && choices.some((s) => s.id === id) ? (haptic(6), onPick(id)) : onGo(id))} i18n={i18n} />
      </div>
    </section>
  );
}

/** How far one update is: asked for, behind the counter, on its site. */
const Progress = ({ state, i18n: { t } }: { state: State; i18n: I18n }) => {
  const at = ['asked', 'working', 'done'].indexOf(state);
  return (
    <span class="flex gap-1.5" role="img" aria-label={t(`updates.state.${state}`)}>
      {[0, 1, 2].map((i) => (
        <span key={i} class="h-1 flex-1 overflow-hidden rounded-full bg-outline-variant/60">
          {i <= at && <span key={String(i < at)} class={`block h-full rounded-full bg-brand ${i < at ? 'lux-step' : 'lux-running'}`} />}
        </span>
      ))}
    </span>
  );
};

function VersionCard({ facts: s, all, now, index, marked, icons, act, i18n }: { facts: ShopFacts; all: Versions; now: Rollout; index: number; marked: boolean; icons: StatusIcons; act: Act; i18n: I18n }) {
  const { t, l, locale, href, ago } = i18n;
  const [ref, seen] = useSeen();
  const [busy, setBusy] = useState(false);
  const to = all.releases[0]!.id;
  const state = standing(s, to);
  const without = missing(s, all.releases);
  const gets = gains(s, without ?? []);
  const mine = s.id === shop.id;
  const target = s.update?.to ?? to;
  const back = !!s.update && !!s.version && all.releases.findIndex((r) => r.id === target) > all.releases.findIndex((r) => r.id === s.version);
  const vars = { name: s.name, version: versionName(target, i18n), count: without?.length ?? 0, when: s.update ? ago(s.update.at) : '' };
  const doIt = async (action: VersionsAction) => {
    setBusy(true);
    haptic(8);
    await act(action);
    setBusy(false);
  };
  const again = state === 'stuck' || state === 'held';
  // Only one shop, whose site can be looked at, while the version is being tried.
  const may = canUpdate(s, to) && !again && (now.tried || (now.phase === 'try' && s.online));
  const link = 'state-layer inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-3 text-label-l font-medium whitespace-nowrap disabled:opacity-70';
  const loud = again;
  const title = state === 'behind' ? (without ? t('updates.behind', vars) : t('updates.unknown')) : t(`updates.state.${state}`);
  const text = state === 'behind' ? (without ? (gets.length ? '' : t('updates.nothing')) : t('updates.unknown.text')) : t(underWay(s) ? (back ? 'updates.going.back' : 'updates.going') : state === 'has' ? 'updates.has.text' : `updates.${state}.text`, vars);
  return (
    <li id={`shop-${s.id}`} class="grid scroll-mt-24 animate-rise-in" style={{ animationDelay: `${Math.min(index % PAGE, 8) * 50}ms` }}>
      <article ref={ref} class={`flex min-w-0 flex-col overflow-clip rounded-[1.75rem] border bg-surface transition-[border-color,box-shadow] duration-(--duration-spatial) ${marked ? 'border-brand shadow-[0_0_0_3px_color-mix(in_oklab,var(--brand)_30%,transparent)]' : 'border-outline-variant/60'}`}>
        <Front facts={s} open={state === 'has' && seen} state={t(`updates.state.${state}`)} i18n={i18n} />
        <div class="flex flex-1 flex-col gap-4 p-4 sm:p-5">
          <div class={`flex items-start gap-3 rounded-[1.25rem] p-3.5 ${loud ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-low'}`} aria-live="polite">
            <span key={state} aria-hidden="true" class={`grid size-10 shrink-0 animate-pop-in place-items-center rounded-full ${loud ? 'bg-on-secondary-container text-secondary-container' : state === 'has' ? 'bg-inverse-surface text-inverse-on-surface' : 'bg-surface-container-high text-on-surface-variant'}`}>
              <SvgIcon name={STATE_ICONS[state]} class={`size-5 ${state === 'working' || state === 'done' ? 'animate-[spin_3s_linear_infinite] motion-reduce:animate-none' : ''}`} />
            </span>
            <div class="flex min-w-0 flex-1 flex-col gap-1 self-center">
              <h3 class="text-title-m font-medium">{title}</h3>
              {text && <p class={`text-body-m ${loud ? '' : 'text-on-surface-variant'}`}>{text}</p>}
              {state === 'behind' && gets.length > 0 && (
                <ul class="mt-1 flex flex-wrap gap-1.5" aria-label={t('updates.gets')}>
                  {gets.map((n) => (
                    <li key={n.icon + l(n.text)} tabIndex={0} data-tooltip={l(n.text)} class="grid size-9 place-items-center rounded-full bg-surface-container-high text-on-surface">
                      <SvgIcon body={icons[n.icon] ?? icons[n.for]} class="size-4.5" />
                      <span class="sr-only">{l(n.text)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          {underWay(s) && <Progress state={state} i18n={i18n} />}
          {state !== 'has' && !back && <Way facts={s} releases={all.releases} i18n={i18n} />}
          {all.byItself && s.before && !underWay(s) && state !== 'held' && (
            <AskFirst label={t('updates.back')} question={t('updates.back.ask', { version: versionName(s.before, i18n) })} keep={t('updates.back.keep')} yes={t('updates.back.yes')} busy={busy} onYes={() => void doIt({ do: 'back', shop: s.id })} />
          )}
          {!all.byItself && (may || again) && <Command text={`${UPDATE} ${s.id}`} i18n={i18n} />}
          {mine && <span class={`${TAG} mt-auto w-fit bg-inverse-surface text-inverse-on-surface`}>{t('shops.here')}</span>}
        </div>
        <div class="flex gap-1 border-t border-outline-variant/60 p-2 empty:hidden">
          {all.byItself && (may || again) && (
            <button type="button" data-ripple disabled={busy} onClick={() => void doIt(again ? { do: 'again', shop: s.id } : { do: 'update', shops: [s.id], to })} class={`${link} bg-secondary-container text-on-secondary-container`} aria-label={t(again ? 'updates.again.of' : now.tried ? 'updates.update.of' : 'updates.try', { name: s.name })}>
              <SvgIcon name={busy ? 'sync-rounded' : again ? 'refresh-rounded' : 'deployed-code-update-outline-rounded'} class={`size-4.5 ${busy ? 'animate-spin' : ''}`} />
              {t(again ? 'updates.again' : now.tried ? 'updates.update' : 'updates.tryHere')}
            </button>
          )}
          {s.online && (
            <a href={mine ? href('/') : pageOf(s, locale, '/')} {...(mine ? {} : { target: '_blank', rel: 'noopener' })} data-ripple class={link} aria-label={t('shops.site.of', { name: s.name })}>
              {t('shops.site')}
              {!mine && <SvgIcon name="open-in-new-rounded" class="size-4 opacity-70" />}
            </a>
          )}
        </div>
      </article>
    </li>
  );
}

/** What a version brings, each thing on a card of its own. */
const Notes = ({ of, icons, i18n: { t, l } }: { of: Release; icons: StatusIcons; i18n: I18n }) => (
  <ul class="flex flex-col gap-2.5">
    {of.notes.map((n, i) => {
      const plan = planOf(n);
      return (
        <li key={n.icon} class="flex animate-rise-in items-start gap-3.5 rounded-[1.25rem] border border-outline-variant/60 bg-surface p-3.5" style={{ animationDelay: `${i * 60}ms` }}>
          <span aria-hidden="true" class="grid size-10 shrink-0 place-items-center rounded-full bg-secondary-container text-on-secondary-container">
            <SvgIcon body={icons[n.icon] ?? icons[n.for]} class="size-5" />
          </span>
          <span class="flex min-w-0 flex-col gap-1.5 self-center">
            <span class="text-body-m">{l(n.text)}</span>
            <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-m text-on-surface-variant">
              {t(`updates.for.${n.for}`)}
              {plan && <span class={`${TAG} border border-outline-variant text-on-surface`}>{t('updates.from', { plan: t(`shops.plan.${plan}`) })}</span>}
            </span>
          </span>
        </li>
      );
    })}
  </ul>
);

function News({ releases: [newest, ...earlier], icons, i18n }: { releases: Release[]; icons: StatusIcons; i18n: I18n }) {
  const { t } = i18n;
  const [open, setOpen] = useState('');
  return (
    <aside class="flex min-w-0 flex-col gap-6" aria-label={t('updates.news')}>
      <section class="flex flex-col gap-3">
        <h2 class={LABEL}>{t('updates.news')}</h2>
        <Notes of={newest!} icons={icons} i18n={i18n} />
      </section>
      <section class="flex flex-col gap-3">
        <h2 class={LABEL}>{t('updates.earlier')}</h2>
        {!earlier.length && (
          <p class="flex items-start gap-3 rounded-[1.25rem] bg-surface-container-low p-3.5 text-body-m text-on-surface-variant">
            <SvgIcon name="event-outline-rounded" class="mt-0.5 size-5 shrink-0" />
            {t('updates.earlier.none')}
          </p>
        )}
        {earlier.map((r) => (
          <div key={r.id}>
            <button type="button" data-ripple aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? '' : r.id)} class="state-layer flex min-h-12 w-full items-center justify-between gap-3 rounded-full border border-outline-variant/60 bg-surface px-4 text-left text-label-l font-medium">
              {versionName(r.id, i18n)}
              <span class="flex items-center gap-2 font-normal text-on-surface-variant">
                {t('updates.things', { count: r.notes.length })}
                <SvgIcon name="expand-more-rounded" class={`size-5 transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open === r.id ? 'rotate-180' : ''}`} />
              </span>
            </button>
            <Reveal open={open === r.id}>
              <div class="pt-2.5">
                <Notes of={r} icons={icons} i18n={i18n} />
              </div>
            </Reveal>
          </div>
        ))}
      </section>
    </aside>
  );
}

function VersionsPage({ visit: { api, here }, photos, icons, i18n, onLost }: { visit: Inside; photos: string[]; icons: StatusIcons; i18n: I18n; onLost: () => void }) {
  const { t, country, intl, locale, href } = i18n;
  const [all, setAll] = useState<Versions>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState('');
  const [list, setList] = useState<VersionList>('all');
  const [many, setMany] = useState(PAGE);
  /** The shop someone chose to try it on, and the card they were led to. */
  const [pick, setPick] = useState<string>();
  const [marked, setMarked] = useState('');
  const timer = useRef(0);

  const failed = (e: unknown) => {
    const key = e instanceof AccountError ? e.key : 'auth.error.generic';
    if (['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(key)) onLost();
    setError(t(key));
  };
  const load = () => api.versions().then(setAll, failed);
  useEffect(() => void load(), []);
  const going = !!all?.shops.some((s) => underWay(s) || (s.setup && s.setup.state !== 'stuck'));
  useEffect(() => {
    if (!going) return;
    const every = window.setInterval(() => void (document.hidden || load()), LOOK_AGAIN);
    return () => clearInterval(every);
  }, [going]);
  const act: Act = async (action) => {
    setError('');
    setBusy(true);
    try {
      setAll(await api.setVersions(action));
      haptic(12);
      return true;
    } catch (e) {
      failed(e);
      void load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  const to = all?.releases[0]?.id ?? '';
  const now = useMemo(() => all && rollout(all.shops, to), [all]);
  const query = words.trim();
  const sorted = useMemo(() => byName(all?.shops ?? [], intl), [all]);
  const shown = useMemo(
    () =>
      query
        ? rank(sorted.map((facts) => ({ id: facts.id, name: facts.name, brandName: facts.owner?.name ?? '', category: country(facts.country), subcategory: t(`shops.plan.${facts.plan}`), facts })), query, locale).map((r) => r.item.facts)
        : sorted.filter((s) => inVersionList(s, list, to)),
    [sorted, query, list],
  );
  const several = sorted.length > 1;
  const go = (next: VersionList) => (setList(next), setWords(''), setMany(PAGE));
  /** Leads to a shop's card, wherever it is in the list. */
  const lead = (id: string) => {
    go('all');
    setMany(Math.max(PAGE, sorted.findIndex((s) => s.id === id) + 1));
    setMarked(id);
    haptic(6);
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`shop-${id}`)?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })));
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setMarked(''), 2600);
  };

  return (
    <div class="flex flex-col gap-4 pt-4">
      <ConsoleHead page="updates" can={here.can} photos={photos} i18n={i18n} />
      {error && <Notice tone="error">{error}</Notice>}
      {!all && error && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => (setError(''), void load())}>
          {t('courier.retry')}
        </Button>
      )}
      {!all && !error && <Spinner label={t('common.loading')} />}
      {all && now && (
        <>
          <Rolling all={all} now={now} pick={pick} onPick={setPick} onGo={lead} act={act} busy={busy} i18n={i18n} />
          <div class="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-7 pt-2 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div class="lg:order-2">
              <div class="lg:sticky lg:top-20">
                <News releases={all.releases} icons={icons} i18n={i18n} />
              </div>
            </div>
            <section class="flex min-w-0 flex-col gap-4" aria-label={t('updates.shops')}>
              <h2 class={LABEL}>{t('updates.shops')}</h2>
              {several && (
                <div class="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                  <Segments value={query ? ('' as VersionList) : list} label={t('updates.shops')} options={versionLists.map((id) => ({ id, label: t(`updates.list.${id}`), count: sorted.filter((s) => inVersionList(s, id, to)).length }))} onChange={go} />
                  <div class="min-w-0 xl:w-72">
                    <SearchBar id="version-search" size="compact" label={t('shops.search')} placeholder={t('shops.searchHint')} clearLabel={t('search.clear')} value={words} onInput={(x) => (setWords(x), setMany(PAGE))} />
                  </div>
                </div>
              )}
              {shown.length > 0 && (
                <ul class="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-2">
                  {shown.slice(0, many).map((s, i) => (
                    <VersionCard key={s.id} facts={s} all={all} now={now} index={i} marked={marked === s.id} icons={icons} act={act} i18n={i18n} />
                  ))}
                  {!several && (
                    <li class="grid animate-rise-in">
                      <section class="lux-banner relative isolate flex flex-col items-center justify-center gap-3 overflow-clip rounded-[1.75rem] px-5 py-8 text-center">
                        <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
                        <SvgIcon name="add-business-outline-rounded" class="size-9 text-brand" />
                        <h3 class="font-display text-headline-s">{t('updates.only')}</h3>
                        <p class="max-w-sm text-body-m text-on-surface-variant">{t('updates.only.text')}</p>
                        <a href={href('/admin/shops/?new=1')} data-ripple class="state-layer press-morph mt-1 inline-flex h-12 items-center rounded-full bg-inverse-surface px-6 text-label-l font-medium text-inverse-on-surface">
                          {t('newShop.add')}
                        </a>
                      </section>
                    </li>
                  )}
                </ul>
              )}
              {!shown.length && (
                <EmptyShelf
                  icon={query ? 'search-off-rounded' : list === 'without' ? 'check-rounded' : 'deployed-code-update-outline-rounded'}
                  title={query ? t('shops.empty.query', { query }) : t(`updates.empty.${list}`)}
                  text={t(query ? 'shops.empty.query.text' : `updates.empty.${list}.text`)}
                  action={t(query ? 'search.clear' : 'shops.empty.all')}
                  onAction={() => (query ? setWords('') : go('all'))}
                />
              )}
              {shown.length > many && (
                <Button type="button" variant="tonal" class="self-center rounded-full" onClick={() => setMany((n) => n + PAGE)}>
                  {t('admin.more')}
                </Button>
              )}
              {now.waiting > 0 && !query && (
                <p class="flex items-start gap-3 rounded-[1.25rem] bg-surface-container-low p-4 text-body-m text-on-surface-variant">
                  <SvgIcon name="construction-rounded" class="mt-0.5 size-5 shrink-0" />
                  {t('updates.waiting', { count: now.waiting })}
                </p>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

export default function AdminVersions({ locale, ...rest }: { locale: string; photos: string[]; icons: StatusIcons }) {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('updates', i18n);
  return door.state === 'in' ? <VersionsPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
