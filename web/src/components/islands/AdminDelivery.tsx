// Where the shop delivers, how, for how much, and how it is paid: the second
// page of the settings (settings-page.tsx), where a change is a draft until it
// is published. Any address can be tried on it first.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { areaFor, deliveryOptions, type DeliveryArea, type DeliveryMethod, type Place } from '@/lib/delivery-areas';
import { areaKind, areaName, asksFor, cashWorks, exampleIn, few, firstBasket, newId, payersIn, withoutArea, withoutMethod, writes, type Regions } from '@/lib/delivery-draft';
import { createI18n, LOCALES, type I18n } from '@/lib/i18n';
import { icons as builtIn } from '@/lib/icons';
import { askedFirst, forGuests, paymentMethods, walletNames, waysToPay, type ShopPayment } from '@/lib/payments';
import settingsJson from '@/data/settings.json';
import { areaLimits, check, connected, methodLimits, paymentLimits, type Values } from '@/lib/settings';
import { shop } from '@/lib/shop';
import { Doorstep, useDoor } from './console-ui';
import { CountryPicker } from './country-picker';
import { ADD, AreaCard, AreaEditor } from './delivery-areas-ui';
import { MethodArt, OrderPath, ParcelLabel, PayArt, ReachMap } from './delivery-visuals';
import { Field, haptic, Reveal, Switch } from './fields';
import { SelectField } from './picker';
import { CARD, SettingsPage, type Editor, type PageProps } from './settings-page';
import { SvgIcon } from './SvgIcon';
import { Beside, Stage } from './stage';
import { TwoParts } from './TwoParts';
import { AskFirst, Button, Chip, ChoiceCard, Notice, Segments } from './ui';

type Icons = Record<string, string>;
/** With more countries than this, how many says more than which. */
const MANY = 12;
/** The wallet whose badge stands for mobile money where people have it (wallets.json). */
const MOMO = 'MTN MoMo';
/** The address being tried, which area is being changed, and what helps to show them. */
interface Trying {
  place: Place;
  basket: string;
  go: (place: Place) => void;
  setBasket: (basket: string) => void;
  /** An area's id, or a new one (for a country, when there is one). */
  open?: string | { country?: string };
  setOpen: (open?: string | { country?: string }) => void;
  regions?: Regions;
  icons: Icons;
}

/** The map of the areas, and an address to try on them. */
function Try({ values, i18n, place, basket, go, setBasket, setOpen, regions, icons }: Editor & Trying) {
  const { t, country } = i18n;
  const areas = values['shipping.areas'];
  const amount = /^\d+$/.test(basket.trim()) ? Number(basket) : 0;
  const at = areaFor(place, areas);
  const options = deliveryOptions(place, amount, areas, values['shipping.methods']);
  const total = amount + (options[0]?.cost ?? 0);
  const ways = options.length ? waysToPay({ payer: place.country, receiver: place.country, area: at?.id, cents: total * 100, delivery: (options[0]?.cost ?? 0) * 100 }, values['payments.methods'], shop.currency) : [];
  const asks = asksFor(place.country, areas);
  const list = asks.region ? regions?.[place.country] : undefined;
  const region = list?.find(([code]) => code === place.region)?.[1];
  const name = [place.city?.trim() || region || (place.postalCode?.trim() && t('areas.postcodeIs', { code: place.postalCode.trim() })), country(place.country)].filter(Boolean).join(', ');
  return (
    <div class="@container">
      <div class="grid grid-cols-[minmax(0,1fr)] items-stretch gap-3 @2xl:grid-cols-[19rem_minmax(0,1fr)]">
        <ReachMap areas={areas} chosen={at?.id} regions={regions} i18n={i18n} onGo={(id) => go(exampleIn(areas.find((a) => a.id === id)!, areas))} />
        <section aria-label={t('areas.try')} class={`${CARD} order-first @2xl:order-none`}>
          <div class="flex flex-col gap-0.5">
            <h2 class="font-display text-headline-s leading-tight">{t('areas.try')}</h2>
            <p class="text-body-m text-on-surface-variant">{t('areas.tryText')}</p>
          </div>
          <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
            <CountryPicker i18n={i18n} label={t('address.country')} value={place.country} onChange={(code) => go({ country: code, city: '' })} currencies={false} />
            {asks.city && <Field label={t('address.city')} value={place.city ?? ''} maxLength={areaLimits.max} autoComplete="off" onInput={(city) => go({ ...place, city })} />}
            {asks.postalCode && writes(place.country, 'postalCode') && <Field label={t('address.postalCode')} value={place.postalCode ?? ''} maxLength={10} autoComplete="off" onInput={(postalCode) => go({ ...place, postalCode })} />}
            {list && <SelectField label={t('areas.region')} value={place.region ?? ''} i18n={i18n} placeholder={t('address.choose')} options={list.map(([code, n]) => ({ value: code!, label: n! }))} onChange={(code) => go({ ...place, region: code })} />}
            <Field label={t('areas.basket')} value={basket} inputMode="numeric" maxLength={8} autoComplete="off" onInput={(v) => setBasket(v.replace(/\D/g, ''))} trailing={<span class="pr-3 text-label-m text-on-surface-variant">{shop.currency}</span>} />
          </div>
          <ParcelLabel
            to={place}
            name={name}
            options={options}
            ways={ways}
            basket={amount}
            icons={icons}
            i18n={i18n}
            none={
              <Button type="button" variant="tonal" class="rounded-full" onClick={() => setOpen(at ? at.id : { country: place.country })}>
                {t(at ? 'areas.change' : 'areas.deliverThere', { country: country(place.country) })}
              </Button>
            }
          />
        </section>
      </div>
    </div>
  );
}

function Areas({ values, i18n, keepAll, place, open, setOpen, go, regions, icons }: Editor & Trying) {
  const { t } = i18n;
  const areas = values['shipping.areas'];
  const methods = values['shipping.methods'];
  const at = areaFor(place, areas);
  const form = (area?: DeliveryArea) => (
    <AreaEditor
      key={area?.id ?? 'new'}
      area={area}
      start={typeof open === 'object' ? open.country : undefined}
      values={values}
      icons={icons}
      regions={regions}
      i18n={i18n}
      onClose={() => setOpen()}
      onSave={(changes, id) => {
        keepAll(changes);
        setOpen();
        const list = changes['shipping.areas']!;
        // The parcel goes where something just changed.
        go(exampleIn(list.find((a) => a.id === id)!, list));
      }}
      onRemove={() => {
        const changes = area && withoutArea(values, area.id);
        if (changes) keepAll(changes);
        setOpen();
      }}
    />
  );
  return (
    <ul class="grid grid-cols-[minmax(0,1fr)] gap-3 @xl:grid-cols-2">
      {areas.map((area) => (
        <li key={area.id} class={open === area.id ? '@xl:col-span-2' : ''}>
          {open === area.id ? form(area) : <AreaCard area={area} areas={areas} methods={methods} here={area.id === at?.id} icons={icons} regions={regions} i18n={i18n} onEdit={() => setOpen(area.id)} />}
        </li>
      ))}
      {areas.length < areaLimits.most && (
        <li class={open || areas.length % 2 === 0 ? '@xl:col-span-2' : ''}>
          {typeof open === 'object' ? (
            form()
          ) : (
            <button type="button" data-ripple onClick={() => setOpen({})} class={`${ADD} h-full`}>
              <SvgIcon name="add-rounded" class="size-5" />
              {t('areas.add')}
            </button>
          )}
        </li>
      )}
    </ul>
  );
}

function MethodEditor({ method, values, icons, i18n, onSave, onRemove, onClose }: { method?: DeliveryMethod; values: Values; icons: Icons; i18n: I18n; onSave: (m: DeliveryMethod) => void; onRemove?: () => void; onClose: () => void }) {
  const { t, l, intl } = i18n;
  const language = new Intl.DisplayNames([intl], { type: 'language' });
  const [icon, setIcon] = useState(method?.icon ?? methodLimits.icons.find((x) => !values['shipping.methods'].some((m) => m.icon === x)) ?? methodLimits.icons[0]!);
  const [label, setLabel] = useState<Record<string, string>>(Object.fromEntries(LOCALES.map(({ id }) => [id, method ? (typeof method.label === 'string' ? method.label : (method.label[id] ?? '')) : ''])));
  const [left, setLeft] = useState<string[]>([]);
  const [tried, setTried] = useState(0);
  const save = (e: Event) => {
    e.preventDefault();
    const next = { id: method?.id ?? newId(label[LOCALES[0]!.id]!, values['shipping.methods'].map((m) => m.id)), icon, label };
    const kept = check('shipping.methods', [next]);
    if (!kept) {
      setTried((n) => n + 1);
      return haptic([30, 40, 30]);
    }
    haptic([10, 40, 10]);
    onSave(kept[0]!);
  };
  return (
    <form noValidate onSubmit={save} aria-label={method ? l(method.label) : t('ways.add')} class="@container flex animate-rise-in flex-col gap-4 rounded-[1.25rem] border border-brand p-4">
      <div class="flex items-center justify-between gap-3">
        <h3 class="font-display text-title-l leading-tight">{method ? l(method.label) : t('ways.add')}</h3>
        <button type="button" data-ripple aria-label={t('common.cancel')} data-tooltip={t('common.cancel')} onClick={onClose} class="state-layer grid size-11 shrink-0 place-items-center rounded-full">
          <SvgIcon name="close-rounded" class="size-5" />
        </button>
      </div>
      <div class="grid gap-3 @xl:grid-cols-2">
        {LOCALES.map(({ id }) => {
          const missing = !label[id]!.trim();
          return (
            <Field
              key={id}
              label={LOCALES.length > 1 ? t('settings.inLanguage', { what: t('ways.name'), language: language.of(id) ?? id }) : t('ways.name')}
              value={label[id]!}
              maxLength={methodLimits.max}
              autoComplete="off"
              error={missing && (tried > 0 || left.includes(id)) ? t('settings.textMissing') : undefined}
              shake={missing ? tried : 0}
              onBlur={() => setLeft((now) => [...now, id])}
              onInput={(v) => setLabel({ ...label, [id]: v })}
            />
          );
        })}
      </div>
      <fieldset class="flex min-w-0 flex-col">
        <legend class="mb-3 text-body-l font-medium">{t('ways.icon')}</legend>
        <div class="flex flex-wrap gap-2">
          {methodLimits.icons.map((x) => (
            <label key={x} class="cursor-pointer" data-tooltip={t(`ways.icon.${x}`)}>
              <input type="radio" name="way-icon" value={x} checked={x === icon} aria-label={t(`ways.icon.${x}`)} onChange={() => (setIcon(x), haptic(6))} class="peer sr-only" />
              <span class="state-layer press-morph grid size-12 place-items-center rounded-full border border-outline-variant peer-checked:border-inverse-surface peer-checked:bg-inverse-surface peer-checked:text-inverse-on-surface peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-secondary">
                <SvgIcon body={icons[x]} class="size-6" />
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {!method && <p class="text-body-m text-on-surface-variant">{t('ways.addText')}</p>}
      <div class="flex flex-wrap items-center justify-between gap-3">
        {method ? (
          onRemove ? (
            <AskFirst label={t('ways.remove')} question={t('ways.removeSure')} keep={t('common.cancel')} yes={t('ways.remove')} onYes={onRemove} />
          ) : (
            <p class="max-w-prose text-body-m text-on-surface-variant">{t('ways.cannotRemove', { country: i18n.country(shop.country) })}</p>
          )
        ) : (
          <span />
        )}
        <Button type="submit" variant="inverse" class="rounded-full max-sm:w-full">
          {t(method ? 'areas.done' : 'ways.add')}
        </Button>
      </div>
    </form>
  );
}

function Methods({ values, i18n, keepAll, icons }: Editor & Trying) {
  const { t, l } = i18n;
  const methods = values['shipping.methods'];
  const areas = values['shipping.areas'];
  const [open, setOpen] = useState<string>();
  const NEW = '+';
  return (
    <ul class="grid grid-cols-[minmax(0,1fr)] gap-3 @xl:grid-cols-2">
      {methods.map((m) => {
        const used = areas.filter((a) => a.methods[m.id]).length;
        const gone = withoutMethod(values, m.id);
        return (
          <li key={m.id} class={open === m.id ? '@xl:col-span-2' : ''}>
            {open === m.id ? (
              <MethodEditor
                method={m}
                values={values}
                icons={icons}
                i18n={i18n}
                onClose={() => setOpen(undefined)}
                onSave={(next) => (keepAll({ 'shipping.methods': methods.map((x) => (x.id === m.id ? next : x)) }), setOpen(undefined))}
                onRemove={gone && (() => (keepAll(gone), setOpen(undefined)))}
              />
            ) : (
              <div class="flex h-full items-center gap-3.5 rounded-[1.25rem] border border-outline-variant/60 p-4">
                <MethodArt icon={icons[m.icon]} />
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="text-title-m leading-snug font-medium">{l(m.label)}</span>
                  <span class="text-body-m text-on-surface-variant">{used ? t('ways.used', { count: used, all: areas.length }) : t('ways.unused')}</span>
                </span>
                <button type="button" data-ripple onClick={() => setOpen(m.id)} aria-label={t('areas.edit', { area: l(m.label) })} data-tooltip={t('common.edit')} class="state-layer press-morph grid size-11 shrink-0 place-items-center rounded-full border border-outline-variant">
                  <SvgIcon name="edit-outline-rounded" class="size-5" />
                </button>
              </div>
            )}
          </li>
        );
      })}
      {methods.length < methodLimits.most && (
        <li class={open || methods.length % 2 === 0 ? '@xl:col-span-2' : ''}>
          {open === NEW ? (
            <MethodEditor values={values} icons={icons} i18n={i18n} onClose={() => setOpen(undefined)} onSave={(m) => (keepAll({ 'shipping.methods': [...methods, m] }), setOpen(undefined))} />
          ) : (
            <button type="button" data-ripple onClick={() => setOpen(NEW)} class={`${ADD} h-full`}>
              <SvgIcon name="add-rounded" class="size-5" />
              {t('ways.add')}
            </button>
          )}
        </li>
      )}
    </ul>
  );
}

/** What is asked for online before a parcel paid on delivery leaves, on the order being tried. */
function AskBefore({ pay, values, place, basket, regions, i18n, onChange }: { pay: ShopPayment; values: Values; place: Place; basket: string; regions?: Regions; i18n: I18n; onChange: (p: ShopPayment) => void }) {
  const { t, money, intl } = i18n;
  const [refused, setRefused] = useState(0);
  const { first, ...rest } = pay;
  const kind = first === undefined ? 'none' : first === 'delivery' ? 'delivery' : 'share';
  const online = values['payments.methods'].some((p) => p.provider);
  const ask = (next?: ShopPayment['first']) => {
    if (next !== undefined && !online) return void (setRefused((n) => n + 1), haptic([30, 40, 30]));
    setRefused(0);
    onChange(next === undefined ? rest : { ...rest, first: next });
  };
  const amount = /^\d+$/.test(basket.trim()) ? Number(basket) : 0;
  // Where it is taken: the place being tried, or else the first area that has it.
  const areas = values['shipping.areas'];
  const tried = areaFor(place, areas);
  const area = tried && (!pay.areas || pay.areas.includes(tried.id)) ? tried : areas.find((a) => !pay.areas || pay.areas.includes(a.id))!;
  const cost = deliveryOptions(area === tried ? place : exampleIn(area, areas), amount, areas, values['shipping.methods'])[0]?.cost ?? 0;
  const total = (amount + cost) * 100;
  const before = askedFirst(first, total, cost * 100);
  const sum = (cents: number) => money(String(cents / 100), shop.currency);
  return (
    <div class="flex flex-col gap-3 border-t border-outline-variant/50 pt-4">
      <span class="flex flex-col gap-0.5">
        <span class="text-body-l font-medium">{t('pay.before')}</span>
        <span class="text-body-m text-on-surface-variant">{t('pay.before.hint')}</span>
      </span>
      {/* What is hidden here leaves no gap behind. */}
      <div class="flex flex-col">
        <Segments value={kind} label={t('pay.before')} options={(['none', 'delivery', 'share'] as const).map((id) => ({ id, label: t(`pay.before.${id}`) }))} onChange={(id) => ask(id === 'none' ? undefined : id === 'delivery' ? id : paymentLimits.first[1])} />
        <Reveal open={kind === 'share'}>
          <div role="radiogroup" aria-label={t('pay.before.shares')} class="flex flex-wrap gap-2 p-0.5 pt-3">
            {paymentLimits.first.map((n) => (
              <Chip key={n} name="ask-first" value={String(n)} label={new Intl.NumberFormat(intl, { style: 'percent' }).format(n / 100)} checked={first === n} onPick={() => ask(n)} />
            ))}
          </div>
        </Reveal>
        <Reveal open={refused > 0}>
          <div class="pt-3">
            <Notice tone="error">{t('pay.before.noOnline')}</Notice>
          </div>
        </Reveal>
        <Reveal open={kind !== 'none' && before > 0}>
          <div class="pt-3">
            <Stage label={t('settings.sees')}>
              <div class="mx-auto flex w-full max-w-md flex-col gap-3">
                <p class="text-body-m">{t('pay.before.example', { amount: sum(total), place: areaName(area, i18n, regions) })}</p>
                <TwoParts share={before / total} now={{ title: t('payment.first.now'), amount: sum(before) }} later={{ title: t('payment.first.later'), amount: sum(total - before) }} />
              </div>
            </Stage>
          </div>
        </Reveal>
      </div>
      {kind === 'delivery' && <p class="text-body-m text-on-surface-variant">{t('pay.before.free')}</p>}
    </div>
  );
}

/** Where cash is taken, and up to how much. */
function CashRules({ pay, values, regions, i18n, onChange, leave }: { pay: ShopPayment; values: Values; regions?: Regions; i18n: I18n; onChange: (p: ShopPayment | undefined, later?: boolean) => void; leave: () => void }) {
  const { t } = i18n;
  const areas = values['shipping.areas'].filter((a) => Object.keys(a.methods).length);
  const [some, setSome] = useState(!!pay.areas);
  const [limit, setLimit] = useState(pay.upTo === undefined ? '' : String(pay.upTo));
  const [left, setLeft] = useState(false);
  const [none, setNone] = useState(0);
  const chosen = pay.areas ?? [];
  const amount = limit.trim() ? (/^\d+$/.test(limit.trim()) ? Number(limit) : NaN) : undefined;
  const wrong = amount !== undefined && !(amount >= 1 && amount <= paymentLimits.amount);
  const withAreas = (next?: string[]) => {
    const { areas: _, ...rest } = pay;
    onChange({ ...rest, ...(next ? { areas: next } : {}) });
  };
  const pick = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
    if (!next.length) {
      setNone((n) => n + 1);
      return haptic([30, 40, 30]);
    }
    setNone(0);
    haptic(6);
    withAreas(next);
  };
  return (
    <div class="flex flex-col gap-3">
      <Segments
        value={some ? 'some' : 'all'}
        label={t('pay.where')}
        options={[{ id: 'all', label: t('pay.everywhere') }, { id: 'some', label: t('pay.some') }]}
        onChange={(id) => {
          setSome(id === 'some');
          setNone(0);
          if (id === 'all') withAreas();
          // Something has to be chosen: the area of the shop itself, to begin with.
          else withAreas([areas.find((a) => cashWorks(a) && a.countries.includes(shop.country))?.id ?? areas.find(cashWorks)?.id ?? areas[0]!.id]);
        }}
      />
      <Reveal open={some}>
        <div role="group" aria-label={t('pay.where')} class="flex flex-wrap gap-2 p-0.5">
          {areas.map((a) => {
            const works = cashWorks(a);
            const on = chosen.includes(a.id);
            const name = areaName(a, i18n, regions, 1);
            return (
              <button
                key={a.id}
                type="button"
                data-ripple
                aria-pressed={on}
                aria-disabled={!works && !on}
                data-tooltip={works ? undefined : t('pay.cashNot')}
                onClick={() => (works || on ? pick(a.id) : haptic([30, 40, 30]))}
                class={`state-layer press-morph inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-3xl border px-4 py-2 text-left text-label-l transition-colors duration-(--duration-effects) ${on ? 'border-inverse-surface bg-inverse-surface text-inverse-on-surface' : works ? 'border-outline-variant' : 'border-dashed border-outline-variant text-on-surface-variant/70'}`}
              >
                {on && <SvgIcon name="check-rounded" class="size-4 shrink-0 animate-pop-in" />}
                {name}
              </button>
            );
          })}
        </div>
      </Reveal>
      <Reveal open={none > 0}>
        <p role={none ? 'alert' : undefined} class="text-body-m text-error">{t('pay.oneArea')}</p>
      </Reveal>
      <div class="max-w-xs">
        <Field
          label={t('pay.upTo')}
          value={limit}
          inputMode="numeric"
          maxLength={9}
          autoComplete="off"
          hint={t('pay.upToHint')}
          error={left && wrong ? t('areas.wrong.free') : undefined}
          trailing={<span class="pr-3 text-label-m text-on-surface-variant">{shop.currency}</span>}
          onInput={(v) => {
            setLimit(v);
            const n = v.trim() ? (/^\d+$/.test(v.trim()) ? Number(v) : NaN) : undefined;
            const { upTo: _, ...rest } = pay;
            onChange(n === undefined ? rest : n >= 1 && n <= paymentLimits.amount ? { ...rest, upTo: n } : undefined, true);
          }}
          onBlur={() => (setLeft(true), leave())}
        />
      </div>
    </div>
  );
}

function Payments({ values, i18n, keep, leave, regions, place, basket }: Editor & Trying) {
  const { t, l, country } = i18n;
  const FIELD = 'payments.methods';
  const on = values[FIELD];
  const areas = values['shipping.areas'];
  /** Why a way to pay could not be turned off. */
  const [stay, setStay] = useState<'pay.keepOne' | 'pay.keepOnline'>();
  const set = (next: ShopPayment[]) => (setStay(undefined), keep(FIELD, next));
  // What is on in the order it is offered, then what is off; one that needs a company nobody connected comes last.
  const rows = [
    ...on.map((p) => ({ p, on: true, ready: true })),
    ...paymentMethods.filter((m) => !on.some((p) => p.id === m.id)).map((m) => {
      const first = connected.find((p) => p.id === m.id);
      return { p: { id: m.id, ...(first?.provider ? { provider: first.provider } : {}) } as ShopPayment, on: false, ready: !m.online || !!first };
    }),
  ].sort((a, b) => Number(b.ready) - Number(a.ready));
  return (
    <div class="flex flex-col gap-3">
      <ol class="flex flex-col gap-3">
        {rows.map(({ p, on: active, ready }, i) => {
          const method = paymentMethods.find((m) => m.id === p.id)!;
          const people = ready ? payersIn(p, areas).map(country) : [];
          return (
            <li key={p.id} class={`@container flex animate-rise-in flex-col gap-4 rounded-[1.25rem] border p-4 ${active ? 'border-outline-variant/60' : 'border-dashed border-outline-variant'}`}>
              <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3">
                <PayArt id={p.id === 'mobile_money' && payersIn(p, areas).some((c) => walletNames(c).includes(MOMO)) ? 'momo' : p.id} on={active} />
                <span class="flex min-w-0 flex-col gap-0.5 @max-sm:col-span-3 @max-sm:row-start-2">
                  <span class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span class="text-title-m leading-snug font-medium">{l(method.label)}</span>
                    {active && i === 0 && on.length > 1 && <span class="inline-flex h-6 items-center rounded-full bg-secondary-container px-2.5 text-label-m font-medium text-on-secondary-container" data-tooltip={t('pay.firstTip')}>{t('pay.first')}</span>}
                  </span>
                  <span class="text-body-m text-on-surface-variant" data-tooltip={people.length > 2 && people.length <= MANY ? people.join(', ') : undefined}>
                    {!ready ? t('pay.notReady') : people.length === 0 ? t('pay.nobody') : people.length > MANY ? t('pay.countries', { count: people.length }) : t('pay.people', { count: people.length, list: few(people, i18n) })}
                  </span>
                </span>
                <span class="flex items-center gap-2 @max-sm:col-start-3 @max-sm:row-start-1">
                  {active && i > 0 && (
                    <button
                      type="button"
                      data-ripple
                      aria-label={t('pay.earlier', { way: l(method.label) })}
                      data-tooltip={t('pay.earlierTip')}
                      onClick={() => (set([...on.slice(0, i - 1), p, on[i - 1]!, ...on.slice(i + 1)]), haptic(6))}
                      class="state-layer press-morph grid size-11 place-items-center rounded-full border border-outline-variant"
                    >
                      <SvgIcon name="arrow-upward-rounded" class="size-5" />
                    </button>
                  )}
                  {ready ? (
                    <Switch
                      checked={active}
                      label={l(method.label)}
                      onChange={(now) => {
                        if (now) return set([...on, p]);
                        const left = on.filter((x) => x.id !== p.id);
                        const why = !left.length ? 'pay.keepOne' : left.some((x) => x.first !== undefined) && !left.some((x) => x.provider) ? 'pay.keepOnline' : undefined;
                        if (why) return void (setStay(why), haptic([30, 40, 30]));
                        set(left);
                      }}
                    />
                  ) : (
                    <SvgIcon name="lock-outline-rounded" class="size-5 text-on-surface-variant" />
                  )}
                </span>
              </div>
              {active && !method.online && <AskBefore pay={p} values={values} place={place} basket={basket} regions={regions} i18n={i18n} onChange={(next) => set(on.map((x) => (x.id === p.id ? next : x)))} />}
              {active && !method.online && (
                <CashRules pay={p} values={values} regions={regions} i18n={i18n} leave={() => leave(FIELD)} onChange={(next, later) => keep(FIELD, next && on.map((x) => (x.id === p.id ? next : x)), later)} />
              )}
            </li>
          );
        })}
      </ol>
      <Reveal open={!!stay}>
        <Notice tone="error">{t(stay ?? 'pay.keepOne')}</Notice>
      </Reveal>
      <p class="px-1 text-body-m text-on-surface-variant">{t('pay.own')}</p>
    </div>
  );
}

const GUEST_ICONS = { anyone: 'storefront-outline-rounded', online: 'lock-outline-rounded', account: 'person-outline-rounded' } as const;
/** Who may order without an account, and what that asks of somebody new. */
function Guests({ values, i18n, keep }: Editor) {
  const { t } = i18n;
  const FIELD = 'payments.guests';
  const rule = values[FIELD];
  return (
    <Beside stage={<OrderPath rule={rule} payments={values['payments.methods']} i18n={i18n} />}>
      <div role="radiogroup" aria-label={t(`settings.${FIELD}`)} class="flex flex-col gap-2.5">
        {(settingsJson.fields[FIELD].of as (typeof rule)[]).map((id) => (
          <ChoiceCard key={id} name="guests" value={id} checked={rule === id} onPick={() => keep(FIELD, id)} icon={builtIn[GUEST_ICONS[id]]} title={t(`settings.${FIELD}.${id}`)} detail={t(`settings.${FIELD}.${id}Text`)} />
        ))}
      </div>
      {rule === 'online' && !forGuests(values['payments.methods'], rule) && <Notice tone="error">{t('guests.noneOnline')}</Notice>}
      <p class="px-1 text-body-m text-on-surface-variant">{t('guests.limits')}</p>
    </Beside>
  );
}

export default function AdminDelivery({ locale, ...rest }: PageProps & { locale: string }): ComponentChildren {
  const i18n = useMemo(() => createI18n(locale), [locale]);
  const [door, knock] = useDoor('settings', i18n);
  const [place, setPlace] = useState<Place>();
  const [basket, setBasket] = useState<string>();
  const [open, setOpen] = useState<Trying['open']>();
  const [regions, setRegions] = useState<Regions>();
  // The names of regions, which only this page needs all of. Without them their codes are shown.
  useEffect(() => void import('@/data/address/subdivisions.json').then((m) => setRegions(m.default.countries as Regions), () => undefined), []);
  if (door.state !== 'in') return <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
  const trying = ({ values }: Editor): Trying => {
    const areas = values['shipping.areas'];
    const near = areas.filter((a) => a.countries.includes(shop.country) && Object.keys(a.methods).length);
    const home = near.find((a) => areaKind(a) === 'countries') ?? near[0] ?? areas[0]!;
    return {
      place: place ?? exampleIn(home, areas),
      basket: basket ?? String(firstBasket(areas)),
      go: setPlace,
      setBasket,
      open,
      setOpen: (next) => {
        setOpen(next);
        // It opens in its place in the list, which can be far down.
        if (typeof next === 'object') window.setTimeout(() => document.getElementById('section-areas')?.scrollIntoView({ block: 'end' }), 50);
      },
      regions,
      icons: rest.icons,
    };
  };
  return (
    <SettingsPage
      page="delivery"
      visit={door.visit}
      i18n={i18n}
      onLost={() => knock(true)}
      top={(e) => <Try {...e} {...trying(e)} />}
      body={{ areas: (e) => <Areas {...e} {...trying(e)} />, methods: (e) => <Methods {...e} {...trying(e)} />, payments: (e) => <Payments {...e} {...trying(e)} />, guests: (e) => <Guests {...e} /> }}
      {...rest}
    />
  );
}
