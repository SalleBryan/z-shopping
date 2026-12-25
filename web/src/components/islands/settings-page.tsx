// The pages of the settings: their sections, what is not published yet, and
// the versions before. Each page brings what goes in its sections. A change is
// kept as a draft as soon as it is right; publishing makes it the shop's, and
// any earlier version can be brought back. The limits are in
// src/data/settings.json, and the shop's API checks them again.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { aboutChanges } from '@/lib/about';
import { AccountError } from '@/lib/account';
import { whatChanged } from '@/lib/delivery-draft';
import { homeChanges } from '@/lib/home';
import type { I18n } from '@/lib/i18n';
import { changedFields, check, inShort, pages, same, sections, standing, undoing, withDraft, type Field as Setting, type Settings, type SettingsAction, type SettingsPageId, type Values, type Version } from '@/lib/settings';
import { ConsoleHead, Monogram, type Inside } from './console-ui';
import { haptic, LoadingIndicator } from './fields';
import type { StatusIcons } from './orders-ui';
import { Seal } from './settings-visuals';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, IconCircle, Notice, Spinner, ToolButton } from './ui';

export const CARD = 'flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 sm:p-5';
const LABEL = 'text-label-m tracking-[0.2em] text-on-surface-variant uppercase';
export const LINK = 'state-layer press-morph -ml-3 inline-flex h-10 w-fit items-center gap-1.5 rounded-full px-3 text-label-l font-medium underline underline-offset-4 disabled:opacity-60';
/** How long after the last key a change is kept, without waiting for the field to be left. */
const PAUSE = 900;

export interface Editor {
  values: Values;
  /** Keeps a value in the draft, now or once the typing stops; undefined when it is not right yet. */
  keep: (field: Setting, value: unknown, later?: boolean) => void;
  /** Keeps several values at once, each already right. */
  keepAll: (values: Partial<Values>) => void;
  /** The field was left, so what was typed is kept without waiting. */
  leave: (field: Setting) => void;
  /** Sends a photo to be used in the draft, and says what it is called there. */
  send: (file: Blob) => Promise<string>;
  /** Where to see the photos that were sent. */
  sent: Record<string, string>;
  /** Goes up when publishing finds something not right, to shake it. */
  shake: number;
  i18n: I18n;
}

/** A colour is seen before it is read. */
const Dot = ({ field, value }: { field: Setting; value: unknown }) => (field === 'shop.themeSeed' ? <span aria-hidden="true" style={{ backgroundColor: value as string }} class="mr-1.5 inline-block size-3.5 rounded-full align-[-0.15em] ring-1 ring-on-surface/20" /> : null);

type Act = (action: SettingsAction, said?: string) => Promise<boolean>;

/** How many lines of what changed one setting shows. */
const LINES = 6;
/** What is not published yet, or where the last publication stands; `fresh` when it was made just now, here. */
function Publishing({ now, shown, fresh, busy, i18n, act, onPublish }: { now: Settings; shown?: number; fresh: boolean; busy: boolean; i18n: I18n; act: Act; onPublish: () => void }) {
  const { t, ago } = i18n;
  const changed = changedFields(now);
  const { draft } = now;
  if (draft)
    return (
      <section id="changes" class="flex animate-rise-in scroll-mt-20 flex-col gap-4 rounded-[1.5rem] border border-brand p-4 sm:p-5">
        <div class="flex flex-col gap-0.5">
          <h2 class="font-display text-headline-s leading-tight">{t('settings.draft', { count: changed.length })}</h2>
          <p class="text-body-m text-on-surface-variant">{t('settings.draft.text', { by: draft.by, when: ago(draft.at) })}</p>
        </div>
        <ul class="flex flex-col gap-2">
          {changed.map((field) => {
            const lines = aboutChanges(field, now.values[field], draft.values[field], i18n) ?? homeChanges(field, now.values[field], draft.values[field], i18n) ?? whatChanged(field, now.values[field], draft.values[field], withDraft(now)['shipping.methods'], withDraft(now)['shipping.areas'], i18n);
            return (
              <li key={field} class="flex animate-rise-in items-start justify-between gap-3 rounded-2xl bg-surface-container-low py-2.5 pr-2 pl-4">
                <span class="flex min-w-0 flex-col py-0.5 text-body-m wrap-anywhere">
                  <span class="font-medium">{t(`settings.${field}`)}</span>
                  {lines ? (
                    lines.slice(0, LINES).map((x) => <span key={x} class="text-on-surface-variant">{x}</span>)
                  ) : (
                    <>
                      <span class="line-clamp-2 text-on-surface-variant line-through decoration-on-surface-variant/50">
                        <span class="sr-only">{t('settings.was')} </span>
                        <Dot field={field} value={now.values[field]} />
                        {inShort(field, now.values[field], i18n)}
                      </span>
                      <span class="line-clamp-3">
                        <span class="sr-only">{t('settings.becomes')} </span>
                        <Dot field={field} value={draft.values[field]} />
                        {inShort(field, draft.values[field], i18n)}
                      </span>
                    </>
                  )}
                  {lines && lines.length > LINES && <span class="text-on-surface-variant">{t('settings.moreChanges', { count: lines.length - LINES })}</span>}
                </span>
                <span class="shrink-0">
                  <ToolButton icon="replay-rounded" label={t('settings.undo', { what: t(`settings.${field}`) })} onClick={() => void act({ do: 'save', values: undoing(now, field) }, 'undo')} />
                </span>
              </li>
            );
          })}
        </ul>
        <Button type="button" variant="inverse" busy={busy} class="lux-gleam w-full rounded-full tracking-[0.12em] uppercase" onClick={onPublish}>
          {t('settings.publish')}
        </Button>
        {changed.length > 1 && (
          <div class="-my-2">
            <AskFirst label={t('settings.discard')} question={t('settings.discardSure')} keep={t('common.cancel')} yes={t('settings.discard')} busy={busy} onYes={() => void act({ do: 'discard' }, 'discard')} />
          </div>
        )}
      </section>
    );
  const stands = standing(now, shown);
  const seal = { none: 'done', shown: 'done', coming: 'moving', late: 'wrong', waits: 'waits' } as const;
  return (
    <section id="standing" class="lux-banner relative isolate flex animate-rise-in scroll-my-24 flex-col gap-3 overflow-clip rounded-[1.5rem] p-4 sm:p-5">
      <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
      <h2 class={LABEL}>{t('settings.state')}</h2>
      <div class="flex items-center gap-4" role="status">
        <Seal key={fresh ? now.version : 0} state={seal[stands]} fresh={fresh} />
        <p class="flex min-w-0 flex-col">
          <span class="font-display text-title-l leading-tight">{t(`settings.state.${stands}`)}</span>
          <span class="text-body-m text-on-surface-variant">{t(`settings.state.${stands}Text`, { by: now.by ?? '', when: now.at ? ago(now.at) : '' })}</span>
          {fresh && <span class="text-body-m text-on-surface-variant">{t('settings.done.publish')}</span>}
        </p>
      </div>
      {stands === 'late' && (
        <Button type="button" variant="tonal" busy={busy} class="self-start rounded-full" onClick={() => void act({ do: 'update' })}>
          {t('courier.retry')}
        </Button>
      )}
    </section>
  );
}

const SHOWN = 4;
/** Every version, each a step away from being brought back. */
function History({ now, busy, i18n, act }: { now: Settings; busy: boolean; i18n: I18n; act: Act }) {
  const { t, date, ago } = i18n;
  const [all, setAll] = useState(false);
  const back = (version: number, when: string) => (
    <AskFirst
      label={t('settings.restore')}
      question={t(now.draft ? 'settings.restoreOver' : 'settings.restoreSure')}
      keep={t('common.cancel')}
      yes={t('settings.restore')}
      busy={busy}
      onYes={() => void act({ do: 'restore', version }, when)}
    />
  );
  // The first version kept is the shop as it was set up, unless older ones were dropped.
  const start = now.history.at(-1)?.version === 1;
  const card = 'flex min-w-0 flex-col rounded-2xl bg-surface-container-low px-4 py-3';
  const row = (v: Version, i: number) => (
    <li key={v.version} class="lux-thread" style={{ '--d': i }}>
      <Monogram name={v.by} class={`relative size-9 animate-pop-in text-title-m ${i ? '' : 'ring-2 ring-brand ring-offset-2 ring-offset-surface'}`} />
      <div class={card}>
        <span class="flex flex-wrap items-baseline justify-between gap-x-3">
          <span class="text-body-m font-medium">{v.by}</span>
          <span class="text-label-m text-on-surface-variant" data-tooltip={date(v.at, true)}>
            {i ? ago(v.at) : t('settings.log.now', { when: ago(v.at) })}
          </span>
        </span>
        <ul aria-label={t('settings.log.changed')} class="text-body-m text-on-surface-variant">
          {v.changed.map((f) => (
            <li key={f}>{t(`settings.${f}`)}</li>
          ))}
        </ul>
        {i > 0 && back(v.version, 'restore')}
      </div>
    </li>
  );
  return (
    <section class={CARD}>
      <h2 class={LABEL}>{t('settings.history')}</h2>
      {now.history.length ? (
        <ol class="flex flex-col gap-2.5">
          {now.history.slice(0, all ? now.history.length : SHOWN).map(row)}
          {start && (all || now.history.length <= SHOWN) && (
            <li class="lux-thread" style={{ '--d': now.history.length }}>
              <span class="relative grid size-9 animate-pop-in place-items-center rounded-full border border-brand/60 bg-surface text-brand">
                <SvgIcon name="storefront-outline-rounded" class="size-5" />
              </span>
              <div class={card}>
                <span class="text-body-m">{t('settings.log.start')}</span>
                {back(0, 'restore')}
              </div>
            </li>
          )}
        </ol>
      ) : (
        <p class="text-body-m text-on-surface-variant">{t('settings.history.none')}</p>
      )}
      {now.history.length > SHOWN && !all && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => setAll(true)}>
          {t('admin.more')}
        </Button>
      )}
    </section>
  );
}

/** The other pages of the settings, each a page of its own. */
function Pages({ at, icons, i18n: { t, href } }: { at: SettingsPageId; icons: StatusIcons; i18n: I18n }) {
  return (
    <nav aria-label={t('settings.pages')} class="scroll-row -mx-4 -my-1 overflow-x-auto px-4 py-1 sm:mx-0 sm:px-0">
      <ul class="flex w-max gap-2 max-sm:gap-1.5">
        {pages.map((p) => (
          <li key={p.id}>
            <a
              href={href(p.path)}
              data-ripple
              aria-current={p.id === at ? 'page' : undefined}
              class="state-layer press-morph inline-flex h-11 items-center gap-2 rounded-full border border-outline-variant pr-5 pl-4 text-label-l font-medium whitespace-nowrap max-sm:gap-1.5 max-sm:pr-4 max-sm:pl-3 aria-[current=page]:border-inverse-surface aria-[current=page]:bg-inverse-surface aria-[current=page]:text-inverse-on-surface"
            >
              <SvgIcon body={icons[p.icon]} class="size-5" />
              {t(`settings.page.${p.id}`)}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export interface PageProps {
  icons: StatusIcons;
  photos: string[];
}
interface Props extends PageProps {
  page: SettingsPageId;
  /** What goes in each section, by its id. */
  body: Record<string, (editor: Editor) => ComponentChildren>;
  /** Above the sections. */
  top?: (editor: Editor) => ComponentChildren;
}

export function SettingsPage({ page, visit: { api, here }, icons, photos, body, top: above, i18n, onLost }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  const { t } = i18n;
  const [now, setNow] = useState<Settings>();
  const latest = useRef<Settings | undefined>(undefined);
  const [shown, setShown] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [shake, setShake] = useState(0);
  /** The version published from this page just now, whose seal is stamped. */
  const [stamped, setStamped] = useState(0);
  // The seal says that it is published, so it comes into view: on a phone it is far down.
  useEffect(() => {
    if (stamped) document.getElementById('standing')?.scrollIntoView({ block: 'nearest' });
  }, [stamped]);
  /** Goes up when the fields have to take over what is kept: after an undo, or someone else's change. */
  const [round, setRound] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  /** One request at a time, in the order things were changed. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(new Map<Setting, { timer: number; value: unknown }>());
  const wrong = useRef(new Set<Setting>());
  /** The photos sent from here just now. */
  const [fresh, setFresh] = useState<Record<string, string>>({});

  const take = (s: Settings) => {
    latest.current = s;
    setNow(s);
  };
  const failed = (e: unknown) => {
    const key = e instanceof AccountError ? e.key : 'auth.error.generic';
    if (['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(key)) onLost();
    setError(t(key));
    return key;
  };
  const load = () => {
    setError('');
    return api.settings().then(take, failed);
  };
  const look = () =>
    fetch('/settings-version.json', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ version: number }>) : undefined))
      .then((r) => setShown(r?.version), () => undefined);
  useEffect(() => void (load(), look()), []);
  // Until the shop shows what was published, look again from time to time.
  const coming = !!now && standing(now, shown) === 'coming';
  useEffect(() => {
    if (!coming) return;
    const timer = window.setInterval(() => document.visibilityState === 'visible' && void look(), 15_000);
    return () => window.clearInterval(timer);
  }, [coming]);

  const send = (field: Setting) => {
    const asked = waiting.current.get(field);
    if (!asked) return;
    window.clearTimeout(asked.timer);
    waiting.current.delete(field);
    const value = check(field, asked.value);
    if (value === undefined || !latest.current || same(value, withDraft(latest.current)[field])) return;
    setSaving((all) => [...all, field]);
    line.current = line.current
      .then(() => api.set({ do: 'save', values: { [field]: value } }))
      .then((s) => (setError(''), take(s)), failed)
      .finally(() => setSaving((all) => all.filter((_, i) => i !== all.indexOf(field))));
  };
  const keep: Editor['keep'] = (field, value, later = false) => {
    setDone('');
    if (check(field, value) === undefined) wrong.current.add(field);
    else wrong.current.delete(field);
    window.clearTimeout(waiting.current.get(field)?.timer);
    waiting.current.set(field, { value, timer: window.setTimeout(() => send(field), later ? PAUSE : 0) });
  };
  const keepAll: Editor['keepAll'] = (values) => {
    setDone('');
    const fields = Object.keys(values) as Setting[];
    setSaving((all) => [...all, ...fields]);
    line.current = line.current
      .then(() => api.set({ do: 'save', values }))
      .then((s) => (setError(''), take(s)), failed)
      .finally(() => setSaving((all) => all.filter((f) => !fields.includes(f as Setting))));
  };
  const sendPhoto: Editor['send'] = async (file) => {
    const { photo, url } = await api.photo(file, 'settings');
    setFresh((all) => ({ ...all, [photo]: url }));
    return photo;
  };
  const flush = () => [...waiting.current.keys()].forEach(send);
  // Leaving the page keeps what was just typed.
  useEffect(() => {
    const away = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, []);

  const act: Act = async (action, said = '') => {
    // Whatever was being typed is part of it, and comes before it.
    flush();
    setBusy(true);
    setError('');
    setDone('');
    const reset = action.do === 'publish' || action.do === 'update' ? 0 : 1;
    const run = line.current.then(() => api.set(action.do === 'publish' ? { do: 'publish', rev: latest.current?.draft?.rev ?? '' } : action));
    line.current = run.catch(() => undefined);
    try {
      const kept = await run;
      take(kept);
      if (action.do === 'publish') setStamped(kept.version);
      if (reset) (wrong.current.clear(), setShake(0), setRound((n) => n + 1));
      if (said && action.do !== 'publish') setDone(t(said === 'restore' && !latest.current?.draft ? 'settings.done.same' : `settings.done.${said}`));
      haptic([10, 40, 10]);
      void look();
      return true;
    } catch (e) {
      // Someone else was quicker: show how it is now, with why.
      if (failed(e) === 'settings.error.changed') await api.settings().then((s) => (take(s), setRound((n) => n + 1)), () => undefined);
      haptic([30, 40, 30]);
      top.current?.scrollIntoView({ block: 'start' });
      return false;
    } finally {
      setBusy(false);
      if (action.do !== 'publish' && top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: 'start' });
    }
  };
  const publish = () => {
    if (wrong.current.size) {
      setShake((n) => n + 1);
      setError(t('settings.error.fix'));
      haptic([30, 40, 30]);
      const at = sections.find((s) => s.fields.some((f) => wrong.current.has(f as Setting)));
      return document.getElementById(`section-${at?.id}`)?.scrollIntoView({ block: 'start' });
    }
    void act({ do: 'publish', rev: '' }, 'publish');
  };

  const changed = now ? changedFields(now) : [];
  const editor = now && { values: withDraft(now), keep, keepAll, leave: send, send: sendPhoto, sent: { ...now.photos, ...fresh }, shake, i18n };
  return (
    <div ref={top} class="flex scroll-mt-20 flex-col gap-4 pt-4">
      <ConsoleHead page="settings" can={here.can} photos={photos} i18n={i18n} />
      <Pages at={page} icons={icons} i18n={i18n} />
      {error && <Notice tone="error">{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}
      {!now && error && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => void load()}>
          {t('courier.retry')}
        </Button>
      )}
      {!now && !error && <Spinner label={t('common.loading')} />}
      {now && editor && (
        <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
          <div class="flex min-w-0 flex-col gap-3">
            {above?.(editor)}
            {sections.filter((s) => s.page === page).map((s) => {
              const fields = s.fields as Setting[];
              const busyHere = fields.some((f) => saving.includes(f));
              return (
                <section key={`${s.id}-${round}`} id={`section-${s.id}`} aria-labelledby={`title-${s.id}`} class={`${CARD} @container scroll-mt-20`}>
                  <div class="flex items-start gap-3.5">
                    <IconCircle body={icons[s.icon]} tone="sand" />
                    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <h2 id={`title-${s.id}`} class="font-display text-headline-s leading-tight">
                          {t(`settings.section.${s.id}`)}
                        </h2>
                        {(busyHere || fields.some((f) => changed.includes(f))) && (
                          <span class="inline-flex h-6 animate-pop-in items-center gap-1 rounded-full bg-secondary-container px-2.5 text-label-m font-medium text-on-secondary-container" role="status">
                            {busyHere ? <LoadingIndicator class="size-4" /> : <SvgIcon name="check-rounded" class="size-4" />}
                            {t(busyHere ? 'settings.saving' : 'settings.saved')}
                          </span>
                        )}
                      </div>
                      <p class="text-body-m text-on-surface-variant">{t(`settings.section.${s.id}Text`)}</p>
                    </div>
                  </div>
                  {body[s.id]?.(editor)}
                </section>
              );
            })}
          </div>
          <div class="flex min-w-0 flex-col gap-3 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain [scrollbar-color:var(--color-outline-variant)_transparent] [scrollbar-width:thin]">
            <Publishing now={now} shown={shown} fresh={!!stamped && stamped === now.version} busy={busy} i18n={i18n} act={act} onPublish={publish} />
            <History now={now} busy={busy} i18n={i18n} act={act} />
          </div>
        </div>
      )}
      {/* On a phone the changes are far below what is being changed. */}
      {changed.length > 0 && (
        <div class="sticky bottom-3 z-30 flex animate-rise-in items-center max-sm:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] justify-between gap-3 rounded-full bg-inverse-surface py-1.5 pr-1.5 pl-5 text-inverse-on-surface shadow-lg lg:hidden">
          <a href="#changes" class="min-w-0 text-body-m font-medium underline underline-offset-4">
            {t('settings.draft', { count: changed.length })}
          </a>
          <button type="button" data-ripple disabled={busy} onClick={publish} class="state-layer press-morph inline-flex h-11 shrink-0 items-center rounded-full bg-inverse-primary px-5 text-label-l font-medium text-on-primary-container disabled:opacity-60">
            {t('settings.publish')}
          </button>
        </div>
      )}
    </div>
  );
}

