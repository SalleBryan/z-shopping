// Making a new shop, in four short steps: what it is, how it looks, how it
// sells, and a last look. Nothing exists before the last button; until then the
// answers are kept in this tab. What they may be is decided in new-shop.mjs, by
// the same rules as in the platform's API (infra/functions/new_shop.py).
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import paymentMethods from '@/data/payment-methods.json';
import locales from '@/data/locales.json';
import starts from '@/data/new-shop.json';
import { rates } from '@/data/rates.json';
import { AccountError } from '@/lib/account';
import { initials, lettersIn, longestName, mostLetters, readyShades } from '@/lib/brand';
import type { ConsoleBackend } from '@/lib/console';
import type { I18n } from '@/lib/i18n';
import { areaLimits } from '@/lib/settings';
import type { ShopFacts } from '@/lib/shops';
import { setupMinutes } from '@/lib/staff';
import { COUNTRIES, currencyOf, idOf, languagesOf, onlineWay, wrongIn, type Answers } from '../../../new-shop.mjs';
import { CountryPicker } from './country-picker';
import { Field, haptic, Reveal, useShake } from './fields';
import type { StatusIcons } from './orders-ui';
import { SelectField } from './picker';
import { PlanCards } from './plan-cards';
import { ShadeChoice } from './shade-picker';
import { Front, House } from './shop-visuals';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { Button, Notice, Segments, StepBack, StepNext, Steps } from './ui';

const KEPT = 'shop:new-shop';
const STEPS = ['shop', 'look', 'selling', 'create'] as const;
type Step = (typeof STEPS)[number];
type Answer = ReturnType<typeof wrongIn>[number];
const STEP_OF: Record<Answer, Step> = { name: 'shop', id: 'shop', country: 'shop', currency: 'shop', colour: 'look', letters: 'look', plan: 'selling', delivery: 'selling', days: 'selling', languages: 'selling' };
/** In the order they are asked. */
const ASKED = Object.keys(STEP_OF) as Answer[];
const PANEL = 'flex min-w-0 flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 bg-surface p-4 sm:p-5';
const SITE_COUNTRIES = [...COUNTRIES];

interface Draft extends Omit<Required<Answers>, 'url' | 'languages' | 'days'> {
  languages: string[];
  from: string;
  to: string;
  /** Answers someone gave by hand, which no longer follow the others. */
  own: Answer[];
}
const EMPTY: Draft = {
  ...{ id: '', name: '', country: '', currency: '', languages: [], plan: starts.defaults.plan, colour: starts.defaults.themeSeed, letters: '', delivery: '' },
  ...{ from: starts.defaults.deliveryDays.split('-')[0]!, to: starts.defaults.deliveryDays.split('-')[1]!, own: [] },
};
/** `far`: how many steps were opened. */
function kept(): { draft: Draft; step: Step; far: number } {
  try {
    const { draft, step, far = 0 } = JSON.parse(sessionStorage.getItem(KEPT) ?? '{}') as { draft?: Draft; step?: Step; far?: number };
    return { draft: { ...EMPTY, ...draft }, step: STEPS.find((s) => s === step) ?? 'shop', far };
  } catch {
    return { draft: EMPTY, step: 'shop', far: 0 };
  }
}
const answersOf = ({ from, to, own: _, languages, ...a }: Draft): Answers => ({ ...a, languages: languages.join(), days: `${from}-${to}` });
/** A short name nobody has yet. */
function freeId(name: string, taken: string[]) {
  const id = idOf(name);
  if (!taken.includes(id)) return id;
  let n = 2;
  while (taken.includes(`${id}-${n}`)) n++;
  return `${id}-${n}`;
}
/** What may stand in a short name, of what was typed. */
const idIn = (text: string) => text.toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, starts.limits.id);
const digits = (text: string) => text.replace(/\D/g, '');

/** What was answered in one step, which can be opened again from here. */
const Told = ({ title, action, onEdit, children }: { title: string; action: string; onEdit: () => void; children: ComponentChildren }) => (
  <section class="flex min-w-0 items-start gap-2 rounded-[1.25rem] bg-surface-container-low p-4">
    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      <h3 class={`${LABEL} text-on-surface-variant`}>{title}</h3>
      {children}
    </div>
    <button type="button" data-ripple aria-label={action} data-tooltip={action} onClick={onEdit} class="state-layer press-morph -mt-2 -mr-2 grid size-11 shrink-0 place-items-center rounded-full text-on-surface-variant">
      <SvgIcon name="edit-outline-rounded" class="size-5" />
    </button>
  </section>
);

export default function NewShop({ api, taken, icons, i18n, onBack, onMade }: { api: ConsoleBackend; taken: string[]; icons: StatusIcons; i18n: I18n; onBack: () => void; onMade: (facts: ShopFacts) => void }) {
  const { t, l, intl, country, currencyName, money } = i18n;
  const [{ draft: d, step, far }, setAll] = useState(kept);
  /** Fields that were left once, and how often someone tried to go on; both make what is wrong show. */
  const [left, setLeft] = useState<Answer[]>([]);
  const [tried, setTried] = useState(0);
  /** Short names the API says are taken, beside those of the shops on this page. */
  const [gone, setGone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const others = [...taken, ...gone];

  useEffect(() => sessionStorage.setItem(KEPT, JSON.stringify({ draft: d, step, far })), [d, step, far]);
  /** Changes an answer; `by`: which one someone gave by hand. */
  const set = (change: Partial<Draft>, by?: Answer) => setAll((all) => ({ ...all, draft: { ...all.draft, ...change, ...(by && !all.draft.own.includes(by) ? { own: [...all.draft.own, by] } : {}) } }));
  const leave = (what: Answer) => () => setLeft((all) => (all.includes(what) ? all : [...all, what]));

  const answers = answersOf(d);
  const isTaken = others.includes(d.id);
  const lacks = useMemo(() => {
    const wrong = wrongIn(answers);
    return ASKED.filter((what) => wrong.includes(what) || (what === 'id' && isTaken));
  }, [d, isTaken]);
  const at = STEPS.indexOf(step);
  const reach = STEPS.indexOf(lacks[0] ? STEP_OF[lacks[0]] : 'create');
  const here = lacks.filter((what) => STEP_OF[what] === step);
  const shown = (what: Answer) => lacks.includes(what) && (tried > 0 || left.includes(what));
  const shake = (what: Answer) => (lacks.includes(what) ? tried : 0);

  const go = (to: Step) => {
    setAll((all) => ({ ...all, step: to, far: Math.max(all.far, STEPS.indexOf(to)) }));
    setTried(0);
    setError('');
    top.current?.scrollIntoView({ block: 'start' });
  };
  const tryStep = (to: Step) => {
    if (STEPS.indexOf(to) <= reach) return go(to);
    // What is missing is on this step, or on an earlier one that was opened again.
    if (reach !== at) go(STEPS[reach]!);
    setTried((n) => n + 1);
    haptic([30, 40, 30]);
  };
  useEffect(() => {
    if (!tried) return;
    const first = top.current?.querySelector<HTMLElement>('form [aria-invalid=true], form [role=alert]');
    first?.scrollIntoView({ block: 'center' });
    first?.focus({ preventScroll: true });
  }, [tried]);

  const create = async () => {
    if (busy || done) return;
    if (lacks.length) return tryStep('create');
    setBusy(true);
    setError('');
    try {
      const made = await api.create(answers);
      sessionStorage.removeItem(KEPT);
      setDone(true);
      haptic([10, 40, 10]);
      window.setTimeout(() => onMade(made.shop), 900);
    } catch (e) {
      const key = e instanceof AccountError ? e.key : 'auth.error.generic';
      haptic([30, 40, 30]);
      if (key === 'newShop.error.taken') {
        setGone((all) => [...all, d.id]);
        go('shop');
        setLeft((all) => [...all, 'id']);
      }
      setError(t(key));
    }
    setBusy(false);
  };

  const name = d.name.trim();
  const own = d.country ? currencyOf(d.country) : undefined;
  const rated = !!own && own in rates;
  const facts: ShopFacts = { id: d.id, name: name || t('newShop.unnamed'), url: '', locales: d.languages, country: d.country, currency: d.currency, plan: d.plan!, themeSeed: d.colour!, letters: d.letters, online: false, team: 0 };
  const currencies = useMemo(() => Object.keys(rates).map((code) => ({ value: code, label: currencyName(code), detail: code, find: [code] })).sort((a, b) => a.label.localeCompare(b.label, intl)), [intl]);
  const online = d.country && d.currency ? l(paymentMethods.methods.find((m) => m.id === onlineWay(d.country, d.currency!).id)!.label) : '';
  const list = new Intl.ListFormat(intl);
  const price = d.currency && /^\d+$/.test(d.delivery) ? (Number(d.delivery) ? money(d.delivery, d.currency) : t('newShop.free')) : '';
  const days = d.from === d.to ? (d.to === '0' ? t('newShop.sameDay') : t('newShop.days', { count: Number(d.to) })) : t('newShop.daysRange', { from: d.from, to: d.to });
  const languageName = (id: string) => locales.find((x) => x.id === id)?.label ?? id;
  const numbers = { inputMode: 'numeric', autoComplete: 'off', required: true } as const;
  const toolBox = useShake(shown('languages') ? tried : 0);

  const body: Record<Step, () => ComponentChildren> = {
    shop: () => (
      <section class={`${PANEL} grid! grid-cols-[minmax(0,1fr)] items-start gap-5! @lg:grid-cols-2 @lg:gap-x-4!`}>
        <Field
          label={t('newShop.field.name')}
          icon="storefront-outline-rounded"
          value={d.name}
          maxLength={longestName}
          autoComplete="off"
          required
          hint={t('newShop.name.hint')}
          error={shown('name') ? t('newShop.name.wrong') : undefined}
          valid={!!name && !lacks.includes('name')}
          shake={shake('name')}
          onBlur={leave('name')}
          onInput={(v) => set({ name: v, ...(d.own.includes('id') ? {} : { id: freeId(v, others) }), ...(d.own.includes('letters') ? {} : { letters: initials(v) }) })}
        />
        <Field
          label={t('newShop.field.id')}
          icon="link-rounded"
          value={d.id}
          autoComplete="off"
          required
          hint={t('newShop.id.hint')}
          error={d.id && isTaken ? t('newShop.id.taken') : shown('id') ? t('newShop.id.wrong') : undefined}
          valid={!!d.id && !lacks.includes('id')}
          shake={shake('id')}
          onBlur={leave('id')}
          onInput={(v) => set({ id: idIn(v) }, 'id')}
        />
        <CountryPicker
          i18n={i18n}
          codes={SITE_COUNTRIES}
          currencies={false}
          value={d.country}
          label={t('newShop.field.country')}
          placeholder={t('newShop.country.pick')}
          hint={t('newShop.country.hint')}
          error={shown('country') ? t('newShop.country.wrong') : undefined}
          shake={shake('country')}
          onBlur={leave('country')}
          onChange={(code) => {
            const its = currencyOf(code);
            set({ country: code, ...(d.own.includes('currency') ? {} : { currency: its && its in rates ? its : '' }), ...(d.own.includes('languages') ? {} : { languages: languagesOf(code) }) });
          }}
        />
        <SelectField
          i18n={i18n}
          label={t('newShop.field.currency')}
          icon="payments-outline-rounded"
          value={d.currency!}
          options={currencies}
          placeholder={t('newShop.currency.pick')}
          required
          disabled={!d.country}
          hint={d.country && !rated ? t('newShop.currency.none', { country: country(d.country) }) : t('newShop.currency.hint')}
          error={shown('currency') && d.country ? t('newShop.currency.wrong') : undefined}
          shake={shake('currency')}
          onChange={(code) => set({ currency: code }, 'currency')}
        />
      </section>
    ),
    look: () => (
      <>
        <section class={`${PANEL} @container`}>
          <h2 class={LABEL}>{t('newShop.field.colour')}</h2>
          <ShadeChoice seed={d.colour!} shades={readyShades} onPick={(hex) => set({ colour: hex.toUpperCase() })} i18n={i18n} />
        </section>
        <section class={PANEL}>
          <h2 class={LABEL}>{t('newShop.emblem')}</h2>
          <Field
            label={t('settings.brand.letters')}
            value={d.letters!}
            autoComplete="off"
            required
            hint={t('settings.brand.lettersHint', { count: mostLetters })}
            error={shown('letters') ? t('settings.brand.lettersMissing') : undefined}
            valid={!lacks.includes('letters')}
            shake={shake('letters')}
            onBlur={leave('letters')}
            onInput={(v) => set({ letters: lettersIn(v.toLocaleUpperCase(intl)) }, 'letters')}
          />
          <p class="flex items-start gap-2 text-body-m text-on-surface-variant">
            <SvgIcon name="info-outline-rounded" class="mt-0.5 size-4.5 shrink-0" />
            {t('newShop.emblem.later')}
          </p>
        </section>
      </>
    ),
    selling: () => (
      <>
        <section class={PANEL}>
          <h2 id="new-plan" class={LABEL}>
            {t('shops.plan')}
          </h2>
          <PlanCards plan={d.plan!} labelledBy="new-plan" onPick={(plan) => set({ plan })} icons={icons} i18n={i18n} />
        </section>
        <section class={PANEL}>
          <h2 class={LABEL}>{t('newShop.delivery', { country: country(d.country) })}</h2>
          <div class="grid grid-cols-2 items-start gap-x-3 gap-y-4 @lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <div class="col-span-2 @lg:col-span-1">
              <Field
                {...numbers}
                label={t('areas.price')}
                value={d.delivery}
                maxLength={String(areaLimits.amount).length}
                trailing={<span class="pr-3 text-label-m text-on-surface-variant">{d.currency}</span>}
                hint={Number(d.delivery) === 0 && d.delivery ? t('areas.priceFree') : undefined}
                error={shown('delivery') ? t('areas.wrong.price') : undefined}
                shake={shake('delivery')}
                onBlur={leave('delivery')}
                onInput={(v) => set({ delivery: digits(v) })}
              />
            </div>
            <Field {...numbers} label={t('areas.from')} value={d.from} maxLength={3} shake={shake('days')} onBlur={leave('days')} onInput={(v) => set({ from: digits(v) })} />
            <Field {...numbers} label={t('areas.to')} value={d.to} maxLength={3} shake={shake('days')} onBlur={leave('days')} onInput={(v) => set({ to: digits(v) })} />
          </div>
          <p role={shown('days') ? 'alert' : undefined} class={`-mt-2 px-4 text-body-m ${shown('days') ? 'text-error' : 'text-on-surface-variant'}`}>
            {shown('days') ? t(d.from && d.to && Number(d.from) > Number(d.to) ? 'areas.wrong.order' : 'areas.wrong.days', { max: areaLimits.days }) : t('areas.daysHint')}
          </p>
        </section>
        <section class={PANEL}>
          <h2 class={LABEL}>{t('newShop.field.languages')}</h2>
          <div ref={toolBox} class="flex flex-wrap gap-2">
            {locales.map((x) => {
              const on = d.languages.includes(x.id);
              return (
                <label key={x.id} class="cursor-pointer">
                  <input type="checkbox" checked={on} onChange={() => (set({ languages: on ? d.languages.filter((id) => id !== x.id) : [...d.languages, x.id] }, 'languages'), haptic(6))} class="peer sr-only" />
                  <span class="state-layer press-morph inline-flex h-11 items-center gap-2 rounded-full border border-outline-variant px-4 text-label-l font-medium transition-[background-color,color,border-color] duration-(--duration-effects) peer-checked:border-inverse-surface peer-checked:bg-inverse-surface peer-checked:text-inverse-on-surface peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary">
                    {on && <SvgIcon name="check-rounded" class="size-4.5 animate-pop-in" />}
                    {x.label}
                  </span>
                </label>
              );
            })}
          </div>
          <div class="-my-2">
            <Reveal open={d.languages.length > 1}>
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
                <span class="text-body-m">{t('newShop.languages.first')}</span>
                <Segments label={t('newShop.languages.first')} value={d.languages[0] ?? ''} options={locales.filter((x) => d.languages.includes(x.id)).map(({ id, label }) => ({ id, label }))} onChange={(id) => set({ languages: [id, ...d.languages.filter((x) => x !== id)] }, 'languages')} />
              </div>
            </Reveal>
          </div>
          <p role={shown('languages') ? 'alert' : undefined} class={`text-body-m ${shown('languages') ? 'text-error' : 'text-on-surface-variant'}`}>
            {t(shown('languages') ? 'newShop.languages.wrong' : 'newShop.languages.hint')}
          </p>
        </section>
      </>
    ),
    create: () => (
      <>
        <div class="grid grid-cols-[minmax(0,1fr)] gap-3 @xl:grid-cols-2">
          <Told title={t('newShop.step.shop')} action={t('newShop.edit.shop')} onEdit={() => go('shop')}>
            <p class="font-display text-title-l wrap-anywhere">{name}</p>
            <p class="text-body-m wrap-anywhere">{d.id}</p>
            <p class="text-body-m text-on-surface-variant">
              {country(d.country)}, {d.currency}
            </p>
          </Told>
          <Told title={t('newShop.step.look')} action={t('newShop.edit.look')} onEdit={() => go('look')}>
            <p class="flex items-center gap-2.5 text-body-m">
              <span aria-hidden="true" style={{ backgroundColor: d.colour }} class="size-7 shrink-0 rounded-full ring-1 ring-on-surface/20" />
              {t(`settings.brand.shade.${readyShades.find((x) => x.hex === d.colour)?.id ?? 'other'}`, { hex: d.colour! })}
            </p>
            <p class="text-body-m text-on-surface-variant">{t('newShop.check.letters', { letters: d.letters! })}</p>
          </Told>
          <Told title={t('newShop.step.selling')} action={t('newShop.edit.selling')} onEdit={() => go('selling')}>
            <p class="font-display text-title-l">{t(`shops.plan.${d.plan}`)}</p>
            <p class="text-body-m">{t('newShop.check.delivery', { price, days })}</p>
            <p class="text-body-m text-on-surface-variant first-letter:uppercase">{list.format(d.languages.map(languageName))}</p>
          </Told>
          <section class="flex min-w-0 flex-col gap-2.5 rounded-[1.25rem] bg-surface-container-low p-4">
            <h3 class={`${LABEL} text-on-surface-variant`}>{t('newShop.starts')}</h3>
            <ul class="flex flex-col gap-2 text-body-m">
              {(
                [
                  ['payments-outline-rounded', t('newShop.starts.paid', { online })],
                  ['replay-rounded', t('newShop.starts.returns', { count: starts.returns.days })],
                  ['sell-outline-rounded', t('newShop.starts.sale')],
                ] as const
              ).map(([icon, text]) => (
                <li key={icon} class="flex items-start gap-2.5">
                  <SvgIcon name={icon} class="mt-0.5 size-4.5 shrink-0 text-brand" />
                  <span class="min-w-0">{text}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <section class={PANEL}>
          <h2 class={LABEL}>{t('newShop.then')}</h2>
          <ol class="flex flex-col gap-3.5">
            {(['setup', 'owner', 'sale'] as const).map((what, i) => (
              <li key={what} class="flex items-center gap-3">
                <span aria-hidden="true" class="relative grid size-9 shrink-0 animate-pop-in place-items-center rounded-full border border-brand/60 bg-surface text-label-l font-medium text-brand tabular-nums">
                  {i + 1}
                </span>
                <span class="min-w-0 text-body-m">{t(`newShop.then.${what}`, { count: setupMinutes })}</span>
              </li>
            ))}
          </ol>
          <p class="flex items-start gap-2 rounded-2xl bg-secondary-container p-3.5 text-body-m text-on-secondary-container">
            <SvgIcon name="lock-outline-rounded" class="mt-0.5 size-4.5 shrink-0" />
            {t('newShop.forGood')}
          </p>
        </section>
      </>
    ),
  };
  const wanted = list.format(here.map((what) => t(`newShop.field.${what}`).toLocaleLowerCase(intl)));
  return (
    <div ref={top} class="flex scroll-mt-20 animate-fade-in flex-col gap-4 pt-3">
      <div class="flex min-h-11 items-center justify-between gap-3">
        <button type="button" data-ripple onClick={onBack} class="state-layer press-morph -ml-2 inline-flex h-11 items-center gap-1.5 rounded-full pr-3 pl-2 text-label-l font-medium whitespace-nowrap">
          <SvgIcon name="arrow-back-rounded" class="size-5" />
          {t('shops.title')}
        </button>
        {(name || d.country) && !busy && !done && (
          <Button type="button" variant="text" class="h-11 animate-fade-in rounded-full px-4" onClick={() => (setAll({ draft: EMPTY, step: 'shop', far: 0 }), setLeft([]), setTried(0), setError(''))}>
            {t('newShop.clear')}
          </Button>
        )}
      </div>
      <header class="flex flex-col gap-1 px-1">
        <p class={`${LABEL} text-on-surface-variant`}>{t('newShop.title')}</p>
        <h1 class="font-display text-headline-m leading-tight text-balance wrap-anywhere">{at && name ? name : t(`newShop.head.${step}`)}</h1>
      </header>
      {error && <Notice tone="error">{error}</Notice>}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <form
          class="@container flex min-w-0 flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (step === 'create') void create();
            else tryStep(STEPS[at + 1]!);
          }}
        >
          <Steps free steps={STEPS.map((s, i) => ({ id: s, label: t(`newShop.step.${s}`), ...(s === 'create' ? {} : { ready: i <= far && i < reach }), locked: i > reach }))} at={step} label={t('newShop.steps')} onGo={tryStep} />
          {/* On a phone the front of the shop follows each change; beside the form there is room for the whole of it. */}
          {(step === 'look' || step === 'selling') && (
            <div class="sticky top-17 z-10 overflow-clip rounded-[1.5rem] shadow-md lg:hidden">
              <Front facts={facts} state={t('newShop.house')} i18n={i18n} />
            </div>
          )}
          <div key={step} class="flex animate-rise-in flex-col gap-4">
            {body[step]()}
          </div>
          {step !== 'create' && (
            <div class="-mb-1">
              <Reveal open={here.length > 0}>
                <p class={`flex items-start gap-2 px-1 pb-1 text-body-m transition-colors duration-(--duration-effects) ${tried ? 'text-error' : 'text-on-surface-variant'}`} aria-live="polite">
                  <SvgIcon name={tried ? 'error-outline-rounded' : 'edit-note-rounded'} class="mt-px size-5 shrink-0" />
                  {t('products.edit.toGoOn', { what: wanted })}
                </p>
              </Reveal>
            </div>
          )}
          <div class={`flex flex-wrap items-center gap-3 ${at ? 'justify-between' : 'justify-end'}`}>
            {at > 0 && !done && <StepBack label={t(`newShop.step.${STEPS[at - 1]!}`)} onClick={() => go(STEPS[at - 1]!)} />}
            {step === 'create' ? (
              <Button type="submit" variant="inverse" class="h-14 rounded-full px-7 max-sm:flex-1" busy={busy} done={done}>
                <SvgIcon name="add-business-outline-rounded" class="size-5" />
                {t('newShop.create')}
              </Button>
            ) : (
              <StepNext label={t(`newShop.step.${STEPS[at + 1]!}`)} />
            )}
          </div>
        </form>
        <div class={`lg:sticky lg:top-20 ${step === 'create' ? '' : 'max-lg:hidden'}`}>
          <House facts={facts} plan={d.plan!} draft icons={icons} i18n={i18n} />
        </div>
      </div>
    </div>
  );
}
