// One shop, for the platform's people: how far it is and what it needs, which
// plan it is on, whether it takes orders, and what passed between them. A
// change counts at once in the shop's own APIs (infra/functions/terms.py); its
// pages follow once its site has been built again, which this page says.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { ConsoleBackend, TermsAction } from '@/lib/console';
import type { I18n } from '@/lib/i18n';
import { FEATURE_ICONS, featuresOf, planDiffers, PLANS, type Feature } from '@/lib/plan';
import { updateMinutes } from '@/lib/settings';
import { shop } from '@/lib/shop';
import { pageOf, type ShopFacts } from '@/lib/shops';
import { suspendedFor, suspendFor, type TeamChange } from '@/lib/staff';
import { Changes } from './change-log';
import { useShake } from './fields';
import type { StatusIcons } from './orders-ui';
import { TAG } from './product-list';
import { House } from './shop-visuals';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { Button, haptic, Notice, Reveal, Spinner, useDone } from './ui';

const PANEL = 'flex min-w-0 flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 bg-surface p-4 sm:p-5';
/** How often its site is looked at while it has not followed a change yet. */
const LOOK_AGAIN = 20_000;

/** Features, a line each. */
function Lines({ features, icons, text }: { features: Feature[]; icons: StatusIcons; text: (f: Feature) => ComponentChildren }) {
  return (
    <ul class="flex flex-col gap-2 text-body-m">
      {features.map((f) => (
        <li key={f} class="flex items-start gap-2.5">
          <SvgIcon body={icons[FEATURE_ICONS[f]]} class="mt-0.5 size-4.5 shrink-0" />
          <span class="min-w-0">{text(f)}</span>
        </li>
      ))}
    </ul>
  );
}

export function ShopPanel({ id, first, api, icons, next, i18n, onBack, onFacts }: { id: string; first?: ShopFacts; api: ConsoleBackend; icons: StatusIcons; next: (facts: ShopFacts, again: () => Promise<boolean>) => ComponentChildren; i18n: I18n; onBack: () => void; onFacts: (facts: ShopFacts) => void }) {
  const { t, l, locale, href, ago, date } = i18n;
  const [s, setFacts] = useState(first);
  const [log, setLog] = useState<TeamChange[]>();
  const [picked, setPicked] = useState(first?.plan);
  const [closing, setClosing] = useState(false);
  const [why, setWhy] = useState('');
  const [noWhy, setNoWhy] = useState(false);
  const [busy, setBusy] = useState<TermsAction['do']>();
  const [saved, flash] = useDone();
  const [error, setError] = useState('');
  const [told, setTold] = useState(true);
  const [shake, setShake] = useState(0);
  const reasons = useShake(shake);

  const take = (r: Awaited<ReturnType<ConsoleBackend['shop']>>, keep = false) => {
    setFacts(r.shop);
    setLog(r.log);
    if (!keep) setPicked(r.shop.plan);
    if (r.told !== undefined) setTold(r.told);
    onFacts(r.shop);
  };
  const load = (keep = false) => {
    setError('');
    return api.shop(id).then(
      (r) => (take(r, keep), true),
      (e) => (setError(t(e instanceof AccountError ? (e.key === 'order.error.not-found' ? 'shops.gone' : e.key) : 'auth.error.generic')), false),
    );
  };
  useEffect(() => void load(), []);
  // Its site takes a few minutes to follow, so this page looks for itself.
  useEffect(() => {
    if (!s?.behind) return;
    const timer = window.setInterval(() => void (document.hidden || busy || load(true)), LOOK_AGAIN);
    return () => clearInterval(timer);
  }, [s?.behind, busy]);

  const settle = async (action: TermsAction) => {
    setBusy(action.do);
    setError('');
    try {
      take(await api.settle(id, action));
      setClosing(false);
      setWhy('');
      flash();
      haptic([10, 40, 10]);
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      haptic([30, 40, 30]);
      // Someone else was quicker: show what they settled.
      if (e instanceof AccountError && e.key === 'shops.error.changed') void api.shop(id).then((r) => take(r), () => undefined);
    }
    setBusy(undefined);
  };

  const mine = id === shop.id;
  const away = mine ? {} : { target: '_blank', rel: 'noopener' };
  const link = 'state-layer press-morph inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-outline-variant px-4 text-label-l font-medium whitespace-nowrap max-[23rem]:px-3';
  const top = (
    <div class="flex items-center justify-between gap-2">
      <button type="button" data-ripple onClick={onBack} class="state-layer press-morph -ml-2 inline-flex h-11 items-center gap-1.5 rounded-full pr-3 pl-2 text-label-l font-medium whitespace-nowrap">
        <SvgIcon name="arrow-back-rounded" class="size-5" />
        {t('shops.title')}
      </button>
      {s && (
        <span class="flex gap-2">
          <a href={mine ? href('/') : pageOf(s, locale, '/')} {...away} data-ripple class={link} aria-label={t('shops.site.of', { name: s.name })}>
            {t('shops.site')}
            {!mine && <SvgIcon name="open-in-new-rounded" class="size-4 opacity-70 max-[23rem]:hidden" />}
          </a>
          {s.online && (
            <a href={mine ? href('/admin/team/') : pageOf(s, locale, '/admin/team/')} {...away} data-ripple class={link} aria-label={t('shops.team.of', { name: s.name })}>
              {t('shops.team')}
              {!mine && <SvgIcon name="open-in-new-rounded" class="size-4 opacity-70 max-[23rem]:hidden" />}
            </a>
          )}
        </span>
      )}
    </div>
  );
  if (!s)
    return (
      <div class="flex flex-col gap-4 pt-3">
        {top}
        {error ? <Notice tone="error">{error}</Notice> : <Spinner label={t('common.loading')} />}
      </div>
    );

  const plan = picked ?? s.plan;
  const { gains, loses } = planDiffers(s.plan, plan, s.extras);
  const rev = s.rev;
  const reason = suspendedFor(s.suspended?.why);
  const suspend = () => {
    if (!why) {
      setNoWhy(true);
      setShake((n) => n + 1);
      return haptic([30, 40, 30]);
    }
    void settle({ do: 'suspend', why, rev });
  };

  return (
    <div class="flex animate-fade-in flex-col gap-4 pt-3">
      {top}
      {error && <Notice tone="error">{error}</Notice>}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 md:grid-cols-[17rem_minmax(0,1fr)] lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-5">
        <div class="flex min-w-0 flex-col gap-4 md:sticky md:top-20">
          <House facts={s} plan={plan} icons={icons} i18n={i18n} />
        </div>

        <div class="flex min-w-0 flex-col gap-4">
          {s.behind && (
            <section class="flex animate-rise-in flex-wrap items-center gap-x-4 gap-y-3 rounded-[1.25rem] bg-surface-container-low p-4" role="status">
              <SvgIcon name="sync-rounded" class="size-6 shrink-0 animate-[spin_3s_linear_infinite] text-brand motion-reduce:animate-none" />
              <span class="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
                <span class="text-title-m font-medium">{t(told ? 'shops.behind' : 'shops.behind.untold')}</span>
                <span class="text-body-m text-on-surface-variant">{t('shops.behind.text', { count: updateMinutes })}</span>
              </span>
              <Button type="button" variant="tonal" class="rounded-full" busy={busy === 'tell'} onClick={() => void settle({ do: 'tell' })}>
                {t('shops.behind.do')}
              </Button>
            </section>
          )}
          {!s.suspended && next(s, () => load(true))}

          <section class={PANEL} aria-labelledby="plan-title">
            <h2 id="plan-title" class={LABEL}>
              {t('shops.plan')}
            </h2>
            <div role="radiogroup" aria-labelledby="plan-title" class="grid grid-cols-[minmax(0,1fr)] gap-2.5 min-[30rem]:grid-cols-3 md:max-lg:grid-cols-[minmax(0,1fr)]">
              {PLANS.map((p) => (
                <label key={p} class="cursor-pointer">
                  <input type="radio" name="plan" value={p} checked={p === plan} onChange={() => (setPicked(p), haptic(6))} class="peer sr-only" />
                  <span class="state-layer flex h-full flex-col gap-2.5 rounded-2xl border border-outline-variant p-4 transition-[border-color,background-color] duration-(--duration-effects) peer-checked:border-on-surface peer-checked:bg-surface-container-low peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary">
                    <span class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                      <span class="font-display text-title-l">{t(`shops.plan.${p}`)}</span>
                      {p === s.plan && <span class={`${TAG} bg-inverse-surface text-inverse-on-surface`}>{t('shops.plan.now')}</span>}
                    </span>
                    <span class="text-body-m text-on-surface-variant">{t(p === PLANS[0] ? 'shops.plan.base' : 'shops.plan.adds', { plan: t(`shops.plan.${PLANS[PLANS.indexOf(p) - 1] ?? p}`) })}</span>
                    {featuresOf(p).length > 0 && <Lines features={featuresOf(p)} icons={icons} text={(f) => t(`plan.${f}`)} />}
                  </span>
                </label>
              ))}
            </div>
            {s.extras && (
              <p class="text-body-m text-on-surface-variant">{t('shops.plan.extras', { list: new Intl.ListFormat(i18n.intl).format(s.extras.map((f) => t(`plan.${f}`))) })}</p>
            )}
            <div class="-mt-4">
              <Reveal open={plan !== s.plan}>
                <div class="flex flex-col gap-3 pt-4">
                  <div class="flex flex-col gap-3 rounded-2xl bg-surface-container-low p-4" role="status">
                    {gains.length > 0 && (
                      <>
                        <h3 class="text-title-m font-medium">{t('shops.plan.gains')}</h3>
                        <Lines features={gains} icons={icons} text={(f) => <><span class="font-medium">{t(`plan.${f}`)}</span><span class="block text-on-surface-variant">{t(`plan.${f}.needs`)}</span></>} />
                      </>
                    )}
                    {loses.length > 0 && (
                      <>
                        <h3 class="text-title-m font-medium">{t('shops.plan.loses')}</h3>
                        <Lines features={loses} icons={icons} text={(f) => <><span class="font-medium">{t(`plan.${f}`)}</span><span class="block text-on-surface-variant">{t(`plan.${f}.lost`)}</span></>} />
                        <p class="text-body-m font-medium">{t('shops.plan.kept')}</p>
                      </>
                    )}
                    {!gains.length && !loses.length && <p class="text-body-m">{t('shops.plan.same')}</p>}
                  </div>
                  <span class="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="text" class="rounded-full" onClick={() => setPicked(s.plan)}>
                      {t('shops.plan.keep', { plan: t(`shops.plan.${s.plan}`) })}
                    </Button>
                    <Button type="button" variant="inverse" class="rounded-full" busy={busy === 'plan'} onClick={() => void settle({ do: 'plan', plan, rev })}>
                      {t('shops.plan.move', { plan: t(`shops.plan.${plan}`) })}
                    </Button>
                  </span>
                </div>
              </Reveal>
            </div>
            {saved && plan === s.plan && <Saved text={t('shops.saved')} />}
          </section>

          <section class={PANEL} aria-labelledby="orders-title">
            <h2 id="orders-title" class={LABEL}>
              {t('shops.orders')}
            </h2>
            {s.suspended ? (
              <div key="closed" class="flex animate-rise-in flex-col gap-4">
                <div class="flex items-start gap-3.5 rounded-2xl bg-secondary-container p-4 text-on-secondary-container">
                  <SvgIcon body={icons[reason?.icon ?? '']} class="mt-0.5 size-6 shrink-0" />
                  <div class="flex min-w-0 flex-col gap-1">
                    <h3 class="text-title-m font-medium">{t('shops.suspended', { date: date(s.suspended.since, true) })}</h3>
                    <p class="text-body-m">{l(reason?.label ?? '')}</p>
                  </div>
                </div>
                <div class="flex flex-col gap-1 text-body-m">
                  <p class="text-on-surface-variant">{t('shops.suspended.read')}</p>
                  <p class="border-l-2 border-brand pl-3">{l(reason?.text ?? '')}</p>
                </div>
                <Button type="button" variant="inverse" class="self-start rounded-full max-sm:w-full" busy={busy === 'reopen'} onClick={() => void settle({ do: 'reopen', rev })}>
                  {t('shops.reopen')}
                </Button>
              </div>
            ) : (
              <div key="open">
                <Reveal open={!closing}>
                  <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                    <p class="min-w-0 flex-1 basis-56 text-body-m text-on-surface-variant">{t(s.products ? 'shops.orders.open' : 'shops.orders.notYet')}</p>
                    <Button type="button" variant="tonal" class="rounded-full max-sm:w-full" onClick={() => (setClosing(true), setNoWhy(false))}>
                      {t('shops.suspend')}
                    </Button>
                  </div>
                </Reveal>
                <Reveal open={closing}>
                  <div class="flex flex-col gap-4">
                    <div ref={reasons} role="radiogroup" aria-labelledby="why-title" class="flex flex-col gap-2.5">
                      <h3 id="why-title" class={`text-title-m font-medium ${noWhy ? 'text-error' : ''}`}>
                        {t(noWhy ? 'shops.suspend.whyFirst' : 'shops.suspend.why')}
                      </h3>
                      <div class="grid grid-cols-[minmax(0,1fr)] gap-2 min-[30rem]:grid-cols-2 md:max-lg:grid-cols-[minmax(0,1fr)]">
                        {suspendFor.map((r) => (
                          <label key={r.id} class="cursor-pointer">
                            <input type="radio" name="why" value={r.id} checked={why === r.id} onChange={() => (setWhy(r.id), setNoWhy(false), haptic(6))} class="peer sr-only" />
                            <span class={`state-layer flex h-full min-h-14 items-center gap-3 rounded-2xl border px-4 py-3 text-body-m transition-[border-color,background-color] duration-(--duration-effects) peer-checked:border-on-surface peer-checked:bg-surface-container-low peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary ${noWhy ? 'border-error' : 'border-outline-variant'}`}>
                              <SvgIcon body={icons[r.icon]} class="size-5 shrink-0" />
                              {l(r.label)}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <ul class="flex flex-col gap-2 rounded-2xl bg-surface-container-low p-4 text-body-m">
                      {(['customers', 'orders', 'team'] as const).map((who) => (
                        <li key={who} class="flex items-start gap-2.5">
                          <SvgIcon name={who === 'customers' ? 'door-front-outline-rounded' : who === 'orders' ? 'package-2-outline-rounded' : 'group-outline-rounded'} class="mt-0.5 size-4.5 shrink-0" />
                          {t(`shops.suspend.${who}`)}
                        </li>
                      ))}
                    </ul>
                    <span class="flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="text" class="rounded-full" onClick={() => (setClosing(false), setWhy(''))}>
                        {t('shops.suspend.no')}
                      </Button>
                      <Button type="button" variant="inverse" class="rounded-full" busy={busy === 'suspend'} onClick={suspend}>
                        {t('shops.suspend.yes')}
                      </Button>
                    </span>
                  </div>
                </Reveal>
              </div>
            )}
          </section>

          <section class={PANEL} aria-label={t('shops.people')}>
            <h2 class={LABEL}>{t('shops.people')}</h2>
            <dl class="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-4 text-body-m min-[30rem]:grid-cols-2 md:max-lg:grid-cols-[minmax(0,1fr)]">
              <Fact term={t('shops.people.owner')}>
                {s.owner ? (
                  <>
                    {s.owner.name}
                    <a href={`mailto:${s.owner.email}`} class="block w-fit max-w-full truncate text-on-surface-variant underline underline-offset-4">
                      {s.owner.email}
                    </a>
                  </>
                ) : (
                  t('shops.people.noOwner')
                )}
              </Fact>
              <Fact term={t('shops.people.team')}>
                {s.team > 0 && t('shops.people.count', { count: s.team })}
                <span class={s.team ? 'block text-on-surface-variant' : ''}>{s.seen ? t('shops.seen', { when: ago(s.seen) }) : t('shops.neverSeen')}</span>
              </Fact>
            </dl>
            <p class="text-body-m text-on-surface-variant">{s.support ? t('shops.support', { date: date(s.support) }) : t('shops.people.noOrders')}</p>
          </section>

          {log && <Changes log={log} title={t('team.log')} none={t('shops.log.none')} named class={PANEL} i18n={i18n} />}
        </div>
      </div>
    </div>
  );
}

const Fact = ({ term, children }: { term: string; children: ComponentChildren }) => (
  <div class="min-w-0">
    <dt class="text-on-surface-variant">{term}</dt>
    <dd class="font-medium">{children}</dd>
  </div>
);
const Saved = ({ text }: { text: string }) => (
  <p class="flex animate-rise-in items-center gap-2 text-body-m font-medium" role="status">
    <SvgIcon name="check-circle-rounded" class="size-5 shrink-0 text-brand" />
    {text}
  </p>
);
