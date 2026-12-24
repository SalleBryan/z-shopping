// What the shop changes by itself. Each change is kept as a draft as soon as
// it is right; publishing makes it the shop's, and any earlier version can be
// brought back. The limits are in src/data/settings.json, and the shop's API
// checks them again.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { createI18n, LOCALES, type I18n } from '@/lib/i18n';
import { icons as builtIn } from '@/lib/icons';
import { returnTerms } from '@/lib/returns';
import { businessFields, changedFields, check, inShort, lineFits, same, sections, standing, termsIn, withDraft, type Field as Setting, type Settings, type SettingsAction, type Values, type Version } from '@/lib/settings';
import { shop, type Business } from '@/lib/shop';
import settingsJson from '@/data/settings.json';
import { ConsoleHead, Doorstep, Monogram, useDoor, type Inside } from './console-ui';
import { Field, haptic, LoadingIndicator, Reveal, Switch } from './fields';
import type { StatusIcons } from './orders-ui';
import { PaperReceipt, ReturnDials, Seal, ShopFront } from './settings-visuals';
import { Beside } from './stage';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, ChoiceCard, IconCircle, Notice, Spinner, ToolButton } from './ui';

const CARD = 'flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 sm:p-5';
const LABEL = 'text-label-m tracking-[0.2em] text-on-surface-variant uppercase';
const LINK = 'state-layer press-morph -ml-3 inline-flex h-10 w-fit items-center gap-1.5 rounded-full px-3 text-label-l font-medium underline underline-offset-4 disabled:opacity-60';
/** How long after the last key a change is kept, without waiting for the field to be left. */
const PAUSE = 900;

interface Editor {
  values: Values;
  /** Keeps a value in the draft, now or once the typing stops; undefined when it is not right yet. */
  keep: (field: Setting, value: unknown, later?: boolean) => void;
  /** The field was left, so what was typed is kept without waiting. */
  leave: (field: Setting) => void;
  /** Goes up when publishing finds something not right, to shake it. */
  shake: number;
  i18n: I18n;
  /** The home page's main photo, for the picture of the shop. */
  front: string;
}

function About({ values, keep, leave, shake, i18n, front }: Editor) {
  const { t, intl, locale } = i18n;
  const language = new Intl.DisplayNames([intl], { type: 'language' });
  const field = 'shop.description';
  const { max } = settingsJson.fields[field];
  const start = values[field];
  const [text, setText] = useState<Record<string, string>>(Object.fromEntries(LOCALES.map(({ id }) => [id, typeof start === 'string' ? start : (start[id] ?? '')])));
  const [left, setLeft] = useState<string[]>([]);
  /** The language being written is the one shown. */
  const [seen, setSeen] = useState<string>(locale);
  return (
    <Beside stage={<ShopFront text={text[seen] ?? ''} language={LOCALES.length > 1 ? language.of(seen) : undefined} front={front} i18n={i18n} />}>
      {LOCALES.map(({ id }) => {
        const value = text[id]!;
        return (
          <div key={id} onFocusCapture={() => setSeen(id)}>
            <Field
              multiline
              label={LOCALES.length > 1 ? t('settings.inLanguage', { what: t(`settings.${field}`), language: language.of(id) ?? id }) : t(`settings.${field}`)}
              value={value}
              maxLength={max}
              hint={value.length > max * 0.8 ? t('settings.length', { count: value.length, max }) : undefined}
              error={left.includes(id) && !value.trim() ? t('settings.textMissing') : undefined}
              shake={value.trim() ? 0 : shake}
              onInput={(v) => {
                const now = { ...text, [id]: v };
                setText(now);
                keep(field, now, true);
              }}
              onBlur={() => (setLeft((now) => [...now, id]), leave(field))}
            />
          </div>
        );
      })}
    </Beside>
  );
}

const EMPTY: Business = { name: '', address: ['', ''] };
function Seller({ values, keep, leave, shake, i18n }: Editor) {
  const { t, l } = i18n;
  const field = 'shop.business';
  const [seller, setSeller] = useState<Business | null>(values[field]);
  const [left, setLeft] = useState<string[]>([]);
  if (!seller)
    return (
      <Beside stage={<PaperReceipt seller={null} i18n={i18n} />}>
        <div class="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-outline-variant p-4">
          <p class="text-body-m">{t('settings.business.none', { name: shop.name })}</p>
          <Button type="button" variant="tonal" class="rounded-full" onClick={() => setSeller(EMPTY)}>
            <SvgIcon name="add-rounded" class="size-5" />
            {t('settings.business.add')}
          </Button>
        </div>
      </Beside>
    );
  const ids = seller.ids ?? [];
  const { address: lines, ids: rows } = businessFields;
  const change = (more: Partial<Business>, now = false) => {
    const next = { ...seller, ...more };
    setSeller(next);
    keep(field, next, !now);
  };
  /** One text of it: its error once it was left, or when publishing asked. */
  const text = (id: string, spec: { max: number; pattern?: string; required?: boolean }, value: string, missing: string) => {
    const wrong = !value.trim() ? (spec.required ? missing : '') : lineFits(spec, value) ? '' : t(`settings.business.${id}Wrong`);
    return {
      value,
      maxLength: spec.max,
      autoComplete: 'off',
      error: (left.includes(id) || shake > 0) && wrong ? wrong : undefined,
      shake: wrong ? shake : 0,
      onBlur: () => (setLeft((now) => [...now, id]), leave(field)),
    };
  };
  return (
    <Beside stage={<PaperReceipt seller={seller} i18n={i18n} />}>
      <div class="grid gap-3 @xl:grid-cols-2">
        <div class="flex flex-col gap-3">
          <Field label={t('settings.business.name')} icon="storefront-outline-rounded" required {...text('name', businessFields.name, seller.name, t('settings.business.nameMissing'))} onInput={(name) => change({ name })} />
          {seller.address.map((value, i) => (
            <Field
              key={i}
              label={t('settings.business.address', { number: i + 1 })}
              icon="location-on-outline-rounded"
              {...text(`address${i}`, { ...lines, required: i === 0 && !seller.address.some((x) => x.trim()) }, value, t('settings.business.addressMissing'))}
              onInput={(v) => change({ address: seller.address.map((x, n) => (n === i ? v : x)) })}
            />
          ))}
          {seller.address.length < lines.most && (
            <button type="button" data-ripple class={LINK} onClick={() => setSeller({ ...seller, address: [...seller.address, ''] })}>
              {t('settings.business.addLine')}
            </button>
          )}
        </div>
        <div class="flex flex-col gap-3">
          <Field label={t('settings.business.phone')} icon="call-outline-rounded" type="tel" inputMode="tel" {...text('phone', businessFields.phone, seller.phone ?? '', '')} onInput={(phone) => change({ phone })} />
          <Field label={t('settings.business.email')} icon="mail-outline-rounded" type="email" inputMode="email" {...text('email', businessFields.email, seller.email ?? '', '')} onInput={(email) => change({ email })} />
        </div>
      </div>
      <div class="flex flex-col gap-3">
        <h3 class="text-body-l font-medium">{t('settings.business.ids')}</h3>
        <p class="-mt-2 text-body-m text-on-surface-variant">{t('settings.business.idsText')}</p>
        {ids.map((row, i) => {
          const edit = (more: Partial<(typeof ids)[number]>) => change({ ids: ids.map((x, n) => (n === i ? { ...x, ...more } : x)) });
          const half = { label: !!row.value.trim(), value: !!l(row.label).trim() };
          return (
            <div key={i} class="grid animate-rise-in grid-cols-[minmax(0,1fr)_auto] items-start gap-2 @md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
              <Field label={t('settings.business.idLabel')} {...text(`label${i}`, { ...rows.fields.label, required: half.label }, l(row.label), t('settings.business.idMissing'))} onInput={(label) => edit({ label })} />
              <div class="col-start-1 @md:col-start-2">
                <Field label={t('settings.business.idValue')} {...text(`value${i}`, { ...rows.fields.value, required: half.value }, row.value, t('settings.business.idMissing'))} onInput={(value) => edit({ value })} />
              </div>
              <span class="col-start-2 row-start-1 pt-2 @md:col-start-3">
                <ToolButton icon="delete-outline-rounded" label={t('settings.business.idRemove')} onClick={() => change({ ids: ids.filter((_, n) => n !== i) }, true)} />
              </span>
            </div>
          );
        })}
        {ids.length < rows.most && (
          <button type="button" data-ripple class={LINK} onClick={() => setSeller({ ...seller, ids: [...ids, { label: '', value: '' }] })}>
            {t('settings.business.idAdd')}
          </button>
        )}
      </div>
      <AskFirst
        label={t('settings.business.remove')}
        question={t('settings.business.removeSure', { name: shop.name })}
        keep={t('common.cancel')}
        yes={t('settings.business.remove')}
        onYes={() => (setSeller(null), setLeft([]), keep(field, null))}
      />
    </Beside>
  );
}

function Days({ field, keep, leave, values, shake, i18n: { t } }: Editor & { field: 'returns.days' | 'returns.refundDays' }) {
  const { min, max } = settingsJson.fields[field];
  const [text, setText] = useState(String(values[field]));
  const [left, setLeft] = useState(false);
  const value = /^\d+$/.test(text.trim()) ? Number(text) : undefined;
  const wrong = check(field, value) === undefined;
  return (
    <Field
      label={t(`settings.${field}.label`)}
      value={text}
      inputMode="numeric"
      maxLength={String(max).length}
      autoComplete="off"
      error={(left || shake > 0) && wrong ? t('settings.range', { min, max }) : undefined}
      shake={wrong ? shake : 0}
      onInput={(v) => {
        setText(v);
        keep(field, /^\d+$/.test(v.trim()) ? Number(v) : undefined, true);
      }}
      onBlur={() => (setLeft(true), leave(field))}
    />
  );
}

function Returns(editor: Editor) {
  const { values, keep, i18n } = editor;
  const { t, country } = i18n;
  const own = termsIn(values);
  const [stay, setStay] = useState(false);
  const { within, refund, sendBack } = returnTerms(shop.country, new Date(), own);
  const period = (p: { days: number; working?: boolean }) => t(`return.period.${p.working ? 'working' : 'days'}`, { count: p.days });
  const place = country(shop.country);
  // What the law of the shop's own country already asks for, over what is chosen here.
  const law = [
    (within.days !== own.days || within.working) && t('settings.returns.law.days', { country: place, period: period(within) }),
    (refund.days !== own.refundDays || refund.working) && t('settings.returns.law.refund', { country: place, period: period(refund) }),
    sendBack !== own.sendBack && t('settings.returns.law.sendBack', { country: place }),
  ].filter(Boolean);
  const outcome = (id: (typeof own.outcomes)[number], on: boolean) => {
    const next = on ? [...own.outcomes, id] : own.outcomes.filter((o) => o !== id);
    setStay(!next.length);
    if (next.length) keep('returns.outcomes', next);
    else haptic([30, 40, 30]);
  };
  const reads = (
    <ReturnDials within={within} refund={own.outcomes.includes('refund') ? refund : undefined} i18n={i18n}>
      <p class="font-display text-title-l leading-snug text-pretty">
        {t(own.outcomes.length > 1 ? 'product.returns' : `product.returnsOnly.${own.outcomes[0]}`, { period: period(within) })} {t(`product.returnsCost.${sendBack}`)}
      </p>
      {law.map((text) => (
        <p key={String(text)} class="text-body-m text-on-surface-variant">
          {text}
        </p>
      ))}
      <p class="text-body-m text-on-surface-variant">{t('settings.returns.laws')}</p>
    </ReturnDials>
  );
  return (
    <Beside stage={reads}>
      <div class="grid gap-3 @md:grid-cols-2">
        <Days {...editor} field="returns.days" />
        <Days {...editor} field="returns.refundDays" />
      </div>
      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-body-l font-medium">{t('settings.returns.sendBack')}</legend>
        <div class="grid gap-2 @xl:grid-cols-2">
          {(['customer', 'shop'] as const).map((who) => (
            <ChoiceCard
              key={who}
              name="send-back"
              value={who}
              checked={own.sendBack === who}
              onPick={() => keep('returns.sendBack', who)}
              icon={builtIn[who === 'shop' ? 'storefront-outline-rounded' : 'person-outline-rounded']}
              title={t(`settings.returns.sendBack.${who}`)}
              detail={t(`settings.returns.sendBack.${who}Text`)}
            />
          ))}
        </div>
      </fieldset>
      <div class="flex flex-col gap-2">
        <h3 class="text-body-l font-medium">{t('settings.returns.outcomes')}</h3>
        <div class="grid gap-2 @xl:grid-cols-2">
          {(settingsJson.fields['returns.outcomes'].of as typeof own.outcomes).map((id) => (
            <div key={id} class="flex items-center justify-between gap-4 rounded-2xl border border-outline-variant/60 px-4 py-3">
              <span class="text-body-l">{t(`settings.returns.outcomes.${id}`)}</span>
              <Switch checked={own.outcomes.includes(id)} label={t(`settings.returns.outcomes.${id}`)} onChange={(on) => outcome(id, on)} />
            </div>
          ))}
        </div>
        <Reveal open={stay}>
          <p role={stay ? 'alert' : undefined} class="text-body-m text-error">{t('settings.returns.one')}</p>
        </Reveal>
      </div>
    </Beside>
  );
}

const BODY: Record<string, (editor: Editor) => ComponentChildren> = { about: (e) => <About {...e} />, business: (e) => <Seller {...e} />, returns: (e) => <Returns {...e} /> };

type Act = (action: SettingsAction, said?: string) => Promise<boolean>;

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
          {changed.map((field) => (
            <li key={field} class="flex animate-rise-in items-start justify-between gap-3 rounded-2xl bg-surface-container-low py-2.5 pr-2 pl-4">
              <span class="flex min-w-0 flex-col py-0.5 text-body-m wrap-anywhere">
                <span class="font-medium">{t(`settings.${field}`)}</span>
                <span class="line-clamp-2 text-on-surface-variant line-through decoration-on-surface-variant/50">
                  <span class="sr-only">{t('settings.was')} </span>
                  {inShort(field, now.values[field], i18n)}
                </span>
                <span class="line-clamp-3">
                  <span class="sr-only">{t('settings.becomes')} </span>
                  {inShort(field, draft.values[field], i18n)}
                </span>
              </span>
              <span class="shrink-0">
                <ToolButton icon="replay-rounded" label={t('settings.undo', { what: t(`settings.${field}`) })} onClick={() => void act({ do: 'save', values: { [field]: now.values[field] } }, 'undo')} />
              </span>
            </li>
          ))}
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

interface Props {
  icons: StatusIcons;
  photos: string[];
  front: string;
}

function SettingsPage({ visit: { api, here }, icons, photos, front, i18n, onLost }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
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
  return (
    <div ref={top} class="flex scroll-mt-20 flex-col gap-4 pt-4">
      <ConsoleHead page="settings" can={here.can} photos={photos} i18n={i18n} />
      {error && <Notice tone="error">{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}
      {!now && error && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => void load()}>
          {t('courier.retry')}
        </Button>
      )}
      {!now && !error && <Spinner label={t('common.loading')} />}
      {now && (
        <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
          <div class="flex min-w-0 flex-col gap-3">
            {sections.map((s) => {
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
                  {BODY[s.id]?.({ values: withDraft(now), keep, leave: send, shake, i18n, front })}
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

export default function AdminSettings({ locale, ...rest }: Props & { locale: string }): ComponentChildren {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('settings', i18n);
  return door.state === 'in' ? <SettingsPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
