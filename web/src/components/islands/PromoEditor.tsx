// Making or changing a promo code, in three short steps with the ticket
// beside them: what it gives, who can use it, and its name and dates.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { icons } from '@/lib/icons';
import { cleanCode, dayAfter, limits, overBecause, takenOff, type Gives, type PromoAction, type PromoFor, type PromoTerms, type ShopPromo } from '@/lib/promos';
import { shop } from '@/lib/shop';
import { DateField } from './calendar';
import { Reveal, haptic } from './fields';
import { inShop, Ticket } from './promo-ui';
import { LABEL, Stage } from './stage';
import { SvgIcon } from './SvgIcon';
import { Button, Chip, ChoiceCard, Field, Notice, StepBack, StepNext, Steps } from './ui';

const STEPS = ['gives', 'terms', 'name'] as const;
type Step = (typeof STEPS)[number];
type Asked = 'value' | 'atLeast' | 'most' | 'code' | 'ends';
const STEP_OF: Record<Asked, Step> = { value: 'gives', atLeast: 'terms', most: 'terms', code: 'name', ends: 'name' };
const DIGITS = 9;

interface Draft {
  gives: Gives;
  value: string;
  atLeast: string;
  who: PromoFor;
  most: string;
  code: string;
  /** The code was typed, not suggested. */
  own: boolean;
  starts: string;
  ends: string;
}
/** A code that was left before it was saved: what is in it, and how far it is. */
export interface Unfinished {
  d: Draft;
  step: Step;
  far: number;
  /** The edition it changes. */
  rev?: ShopPromo['rev'];
}
const EMPTY: Draft = { gives: 'percent', value: '', atLeast: '', who: 'all', most: '', code: '', own: false, starts: '', ends: '' };
const text = (n?: number) => (n === undefined ? '' : String(n));
/** A code that is over is opened to run again: without what ended it. */
const draftOf = (p: ShopPromo, why?: string): Draft => ({ gives: p.gives, value: text(p.value), atLeast: text(p.atLeast), who: p.who, most: why === 'used' ? '' : text(p.most), code: p.code, own: true, starts: p.starts ?? '', ends: why === 'ended' ? '' : (p.ends ?? '') });
const iconOf = (list: { id: string; icon: string }[], id: string) => icons[list.find((x) => x.id === id)!.icon as keyof typeof icons];

/** A word of the shop's (promos.json) with what the code gives, that no other code has. */
function suggest({ gives, value, who }: Draft, taken: string[]) {
  const word = limits.suggest[who === 'new' ? 'new' : gives];
  const end = gives === 'delivery' ? '' : value;
  const name = (n: string) => word.slice(0, limits.code.max - end.length - n.length) + end + n;
  let n = 2;
  let found = name('');
  while (taken.includes(found)) found = name(`X${n++}`);
  return found;
}

export function PromoEditor({ promo, taken, today, typical, i18n, act, onBack, kept, onKeep, onRestart }: {
  /** The code to change; nothing for a new one. */
  promo?: ShopPromo;
  taken: string[];
  today: string;
  /** The price in the middle of the shop's products, for the example. */
  typical: number;
  i18n: I18n;
  /** Resolves once it is kept; the page then shows it. */
  act: (action: PromoAction) => Promise<() => void>;
  onBack: () => void;
  /** Where someone left off, and where to keep it: nothing once it is saved, or as it was. */
  kept?: Unfinished;
  onKeep: (left?: Unfinished) => void;
  onRestart: () => void;
}) {
  const { t, intl } = i18n;
  const cost = inShop(i18n);
  const why = promo && overBecause(promo, today);
  const [d, setD] = useState<Draft>(() => kept?.d ?? (promo ? draftOf(promo, why) : EMPTY));
  const [step, setStep] = useState<Step>(kept?.step ?? (why === 'used' ? 'terms' : why === 'ended' ? 'name' : 'gives'));
  const [resumed] = useState(!!kept);
  const [far, setFar] = useState(kept?.far ?? (promo ? STEPS.length : 0));
  const [left, setLeft] = useState<Asked[]>([]);
  const [tried, setTried] = useState(0);
  const [gone, setGone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const others = [...taken, ...gone];
  const set = (change: Partial<Draft>) => (setD((all) => ({ ...all, ...change })), setError(''));
  const leave = (what: Asked) => () => setLeft((all) => (all.includes(what) ? all : [...all, what]));

  const fresh = useMemo(() => JSON.stringify(promo ? draftOf(promo, why) : EMPTY), []);
  useEffect(() => onKeep(done || JSON.stringify(d) === fresh ? undefined : { d, step, far, rev: promo?.rev }), [d, step, far, done]);

  const number = (s: string) => (s ? Number(s) : undefined);
  const code = cleanCode(d.code);
  const isTaken = !promo && !!code && others.includes(code);
  const first = d.starts > today ? d.starts : today;
  const lacks = useMemo(() => {
    const wrong: Asked[] = [];
    const value = number(d.value);
    if (d.gives !== 'delivery' && (!value || (d.gives === 'percent' && value > limits.percent.max))) wrong.push('value');
    if (d.atLeast && !number(d.atLeast)) wrong.push('atLeast');
    if (d.most && !(number(d.most)! >= 1 && number(d.most)! <= limits.most)) wrong.push('most');
    if (!promo && (!code || isTaken)) wrong.push('code');
    if (d.ends && d.ends < first) wrong.push('ends');
    return wrong;
  }, [d, isTaken]);
  const at = STEPS.indexOf(step);
  const reach = lacks[0] ? STEPS.indexOf(STEP_OF[lacks[0]]) : STEPS.length;
  const shown = (what: Asked) => lacks.includes(what) && (tried > 0 || left.includes(what));
  const shake = (what: Asked) => (lacks.includes(what) ? tried : 0);

  const go = (to: Step) => {
    if (to === 'name' && !promo && !d.own) set({ code: suggest(d, others) });
    setStep(to);
    setFar((n) => Math.max(n, STEPS.indexOf(to)));
    setTried(0);
    top.current?.scrollIntoView({ block: 'start' });
  };
  const refuse = () => (setTried((n) => n + 1), haptic([30, 40, 30]));
  const tryStep = (to: Step) => {
    if (STEPS.indexOf(to) <= reach) return go(to);
    if (reach !== at) go(STEPS[reach]!);
    refuse();
  };
  useEffect(() => {
    if (!tried) return;
    const wrong = top.current?.querySelector<HTMLElement>('form [aria-invalid=true]');
    wrong?.scrollIntoView({ block: 'center' });
    wrong?.focus({ preventScroll: true });
  }, [tried]);

  const terms: PromoTerms = {
    code: promo?.code ?? code ?? '',
    gives: d.gives,
    who: d.who,
    ...(d.gives !== 'delivery' && d.value ? { value: Number(d.value) } : {}),
    ...(d.atLeast ? { atLeast: Number(d.atLeast) } : {}),
    ...(d.most ? { most: Number(d.most) } : {}),
    ...(d.starts ? { starts: d.starts } : {}),
    ...(d.ends ? { ends: d.ends } : {}),
  };
  const save = async () => {
    if (busy || done) return;
    if (lacks.length) return reach !== at && go(STEPS[reach]!), refuse();
    setBusy(true);
    setError('');
    try {
      const show = await act(promo ? { do: 'edit', rev: promo.rev, ...terms } : { do: 'make', ...terms });
      setDone(true);
      haptic([10, 40, 10]);
      window.setTimeout(show, 700);
    } catch (e) {
      const key = e instanceof AccountError ? e.key : 'auth.error.generic';
      if (key === 'promo.error.taken') setGone((all) => [...all, terms.code]);
      else setError(t(key));
      refuse();
    }
    setBusy(false);
  };

  const bag = Math.max(typical, terms.atLeast ?? 0);
  const off = !lacks.includes('value') && bag ? takenOff(terms, bag * 100, 0) / 100 : 0;
  const example = bag && !lacks.includes('value') && (
    <div class="flex animate-fade-in flex-col gap-0.5 text-body-m" data-tooltip={t('promos.exampleTip')}>
      <p class={`${LABEL} text-on-surface-variant`}>{t('promos.example')}</p>
      <p class="font-medium">{d.gives === 'delivery' ? t('promos.example.delivery', { bag: cost(bag) }) : t('promos.example.bag', { bag: cost(bag), pays: cost(bag - off) })}</p>
      {d.gives === 'amount' && off < Number(d.value) && <p class="text-on-surface-variant">{t('promos.example.capped', { left: 100 - limits.mostOff })}</p>}
    </div>
  );
  const ticket = <Ticket promo={terms} today={today} i18n={i18n} draft />;
  const unit = (what: string) => <span class="pr-4 text-body-l text-on-surface-variant">{what}</span>;
  const digits = (v: string) => v.replace(/\D/g, '').replace(/^0+/, '').slice(0, DIGITS);

  const body: Record<Step, () => preact.JSX.Element> = {
    gives: () => (
      <>
        <div class="grid gap-2.5 @2xl:grid-cols-3" role="radiogroup" aria-label={t('promos.head.gives')}>
          {limits.gives.map(({ id }) => (
            <ChoiceCard key={id} name="gives" value={id} checked={d.gives === id} onPick={() => (set({ gives: id as Gives, value: '' }), setLeft([]), setTried(0))} icon={iconOf(limits.gives, id)} title={t(`promos.gives.${id}`)} detail={t(`promos.gives.${id}.text`)} />
          ))}
        </div>
        <Reveal open={d.gives === 'percent'}>
          <div class="flex flex-col gap-3 pt-2">
            <div class="flex flex-wrap gap-2">
              {limits.percent.steps.map((n) => (
                <Chip key={n} name="percent" value={String(n)} label={new Intl.NumberFormat(intl, { style: 'percent' }).format(n / 100)} checked={d.value === String(n)} onPick={() => set({ value: String(n) })} />
              ))}
            </div>
            <Field label={t('promos.percent')} value={d.gives === 'percent' ? d.value : ''} onInput={(v) => set({ value: digits(v) })} onBlur={leave('value')} inputMode="numeric" autoComplete="off" trailing={unit('%')} hint={t('promos.percent.hint', { max: limits.percent.max })} error={d.gives === 'percent' && shown('value') ? t('promos.percent.wrong', { max: limits.percent.max }) : undefined} shake={d.gives === 'percent' ? shake('value') : 0} />
          </div>
        </Reveal>
        <Reveal open={d.gives === 'amount'}>
          <div class="pt-2">
            <Field label={t('promos.amount')} value={d.gives === 'amount' ? d.value : ''} onInput={(v) => set({ value: digits(v) })} onBlur={leave('value')} inputMode="numeric" autoComplete="off" trailing={unit(shop.currency)} error={d.gives === 'amount' && shown('value') ? t('promos.amount.wrong') : undefined} shake={d.gives === 'amount' ? shake('value') : 0} />
          </div>
        </Reveal>
      </>
    ),
    terms: () => (
      <>
        <div class="grid gap-2.5" role="radiogroup" aria-label={t('promos.head.terms')}>
          {limits.who.map(({ id }) => (
            <ChoiceCard key={id} name="who" value={id} checked={d.who === id} onPick={() => set({ who: id as PromoFor })} icon={iconOf(limits.who, id)} title={t(`promos.who.${id}`)} detail={t(`promos.who.${id}.text`)} />
          ))}
        </div>
        <div class="grid items-start gap-x-3 gap-y-4 pt-2 @xl:grid-cols-2">
          <Field label={t('promos.atLeast')} value={d.atLeast} onInput={(v) => set({ atLeast: digits(v) })} onBlur={leave('atLeast')} inputMode="numeric" autoComplete="off" trailing={unit(shop.currency)} hint={t('promos.atLeast.hint')} error={shown('atLeast') ? t('promos.atLeast.wrong') : undefined} shake={shake('atLeast')} />
          <Field label={t('promos.most')} value={d.most} onInput={(v) => set({ most: digits(v) })} onBlur={leave('most')} inputMode="numeric" autoComplete="off" hint={promo && d.most && Number(d.most) <= promo.used ? t('promos.most.under', { count: promo.used }) : t('promos.most.hint')} error={shown('most') ? t('promos.most.wrong', { max: limits.most }) : undefined} shake={shake('most')} />
        </div>
      </>
    ),
    name: () => (
      <>
        {promo ? (
          <Notice>{t('promos.editNote')}</Notice>
        ) : (
          <div class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2.5">
            <Field
              label={t('promos.code')}
              value={d.code}
              onInput={(v) => set({ code: v.toUpperCase(), own: v !== '' })}
              onBlur={() => (code && set({ code }), leave('code')())}
              autoComplete="off"
              maxLength={limits.code.max + 4}
              valid={!!code && !isTaken}
              hint={t('promos.code.hint', limits.code)}
              error={isTaken ? t('promo.error.taken') : shown('code') ? t('promos.code.hint', limits.code) : undefined}
              shake={shake('code')}
            />
            <button type="button" data-ripple aria-label={t('promos.suggest')} data-tooltip={t('promos.suggest')} onClick={() => (set({ code: suggest(d, others), own: false }), haptic(6))} class="state-layer press-morph grid size-14 place-items-center rounded-full border border-outline-variant">
              <SvgIcon name="autorenew-rounded" class="size-5" />
            </button>
          </div>
        )}
        <fieldset class="flex flex-col gap-3 pt-1">
          <legend class={`${LABEL} pb-3 text-on-surface-variant`}>{t('promos.runs')}</legend>
          <div class="flex flex-wrap gap-2">
            <Chip name="runs" value="" label={t('promos.runs.ever')} checked={!d.ends} onPick={() => set({ ends: '' })} />
            {limits.days.map((n) => (
              <Chip key={n} name="runs" value={String(n)} label={t('promos.runs.days', { count: n })} checked={d.ends === dayAfter(first, n - 1)} onPick={() => set({ ends: dayAfter(first, n - 1) })} />
            ))}
          </div>
          <div class="grid items-start gap-x-3 gap-y-4 pt-2 @lg:grid-cols-2">
            <DateField i18n={i18n} label={t('promos.starts')} value={d.starts} today={today} min={promo?.starts && promo.starts < today ? promo.starts : today} placeholder={t('promos.starts.now')} clear={t('promos.starts.now')} onChange={(starts) => set({ starts, ...(d.ends && d.ends < starts ? { ends: '' } : {}) })} />
            <DateField i18n={i18n} label={t('promos.ends')} value={d.ends} today={today} min={first} placeholder={t('promos.runs.ever')} clear={t('promos.runs.ever')} hint={t('promos.ends.hint')} onChange={(ends) => set({ ends })} />
          </div>
        </fieldset>
      </>
    ),
  };

  return (
    <div ref={top} class="flex scroll-mt-20 animate-fade-in flex-col gap-4 pt-3">
      <button type="button" data-ripple onClick={onBack} class="state-layer press-morph -ml-2 inline-flex h-11 items-center gap-1.5 self-start rounded-full pr-3 pl-2 text-label-l font-medium">
        <SvgIcon name="arrow-back-rounded" class="size-5" />
        {t('promos.title')}
      </button>
      <header class="flex flex-col gap-1 px-1">
        <p class={`${LABEL} text-on-surface-variant`}>{promo ? t('promos.head.edit', { code: promo.code }) : t('promos.new')}</p>
        <h1 class="font-display text-headline-m leading-tight text-balance">{t(promo && step === 'name' ? 'promos.head.until' : `promos.head.${step}`)}</h1>
      </header>
      {resumed && !done && (
        <div class="flex animate-rise-in flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-[1.25rem] bg-secondary-container py-3 pr-3 pl-5 text-on-secondary-container" role="status">
          <p class="min-w-0 flex-1 basis-56 text-body-m font-medium">{t('promos.resumed')}</p>
          <Button type="button" variant="text" class="rounded-full" onClick={onRestart}>
            {t('promos.restart')}
          </Button>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_23rem]">
        <form
          class="@container flex min-w-0 flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (step === 'name') void save();
            else tryStep(STEPS[at + 1]!);
          }}
        >
          <Steps free steps={STEPS.map((id, i) => ({ id, label: t(`promos.step.${id}`), ready: i <= far && i < reach && i !== at, locked: i > reach }))} at={step} label={t('promos.steps')} onGo={tryStep} />
          <div class="lg:hidden">{ticket}</div>
          <div key={step} class="flex animate-rise-in flex-col gap-4">
            {body[step]()}
          </div>
          <div class="lg:hidden">{example}</div>
          <div class={`flex flex-wrap items-center gap-3 pt-1 ${at ? 'justify-between' : 'justify-end'}`}>
            {at > 0 && !done && <StepBack label={t(`promos.step.${STEPS[at - 1]!}`)} onClick={() => go(STEPS[at - 1]!)} />}
            {step === 'name' ? (
              <Button type="submit" variant="inverse" class="h-14 rounded-full px-7 max-sm:flex-1" busy={busy} done={done}>
                <SvgIcon name="confirmation-number-outline-rounded" class="size-5" />
                {t(promo ? 'promos.save' : 'promos.make')}
              </Button>
            ) : (
              <StepNext label={t(`promos.step.${STEPS[at + 1]!}`)} />
            )}
          </div>
        </form>
        <div class="max-lg:hidden lg:sticky lg:top-20">
          <Stage label={t('promos.preview')}>
            {ticket}
            {example}
          </Stage>
        </div>
      </div>
    </div>
  );
}
