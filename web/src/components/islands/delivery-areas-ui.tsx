// The areas a shop delivers to: a card for each, and the form that changes
// one or adds another. What an area is called and where it goes in the list
// follow from its places (delivery-draft.ts).
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { areaFor, fold, type DeliveryArea, type DeliveryMethod } from '@/lib/delivery-areas';
import { areaKind, areaName, exampleIn, newId, ownerOf, placeArea, placeTaken, withoutArea, writes, type AreaKind, type Regions } from '@/lib/delivery-draft';
import type { I18n } from '@/lib/i18n';
import { COUNTRIES } from '@/lib/market';
import { areaLimits, check, fits, postcodeStart, type Values } from '@/lib/settings';
import { shop } from '@/lib/shop';
import { CountryPicker, Flag } from './country-picker';
import { Flags } from './delivery-visuals';
import { Field, haptic, Reveal, Switch } from './fields';
import { SelectField } from './picker';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, Notice, Segments } from './ui';

type Icons = Record<string, string>;
export const ADD = 'state-layer press-morph flex min-h-16 w-full items-center justify-center gap-2 rounded-[1.25rem] border border-dashed border-outline px-4 text-label-l font-medium';

/** Something in a list that can be taken out of it. */
export function Tag({ lead, children, label, onRemove }: { lead?: ComponentChildren; children: ComponentChildren; label: string; onRemove: () => void }) {
  return (
    <li class="inline-flex min-h-11 max-w-full animate-pop-in items-center gap-2 rounded-full bg-surface-container-high pr-1 pl-3 text-label-l">
      {lead}
      <span class="min-w-0 truncate">{children}</span>
      <button type="button" data-ripple aria-label={label} data-tooltip={label} onClick={() => (onRemove(), haptic(6))} class="state-layer grid size-9 shrink-0 place-items-center rounded-full">
        <SvgIcon name="close-rounded" class="size-4" />
      </button>
    </li>
  );
}

/** A field that adds what is typed to a list: with Enter, a comma, or on leaving it. */
function Adder({ label, hint, onAdd, capitals = false }: { label: string; hint?: string; /** What is wrong with it, if anything. */ onAdd: (text: string) => string | undefined; capitals?: boolean }) {
  const { max } = areaLimits;
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [shake, setShake] = useState(0);
  const add = (all = text) => {
    for (const one of all.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)) {
      const wrong = onAdd(one);
      if (wrong) {
        setText(one);
        setError(wrong);
        setShake((n) => n + 1);
        return haptic([30, 40, 30]);
      }
    }
    setText('');
    setError(undefined);
  };
  return (
    <div onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}>
      <Field
        label={label}
        value={text}
        hint={hint}
        error={error}
        shake={shake}
        maxLength={max}
        autoComplete="off"
        onInput={(v) => (setError(undefined), /[,;]/.test(v) ? add(v) : setText(capitals ? v.toUpperCase() : v))}
        onBlur={() => text.trim() && add()}
        trailing={
          text.trim() ? (
            <button type="button" data-ripple aria-label={label} onClick={() => add()} class="state-layer grid size-11 animate-pop-in place-items-center rounded-full">
              <SvgIcon name="add-rounded" class="size-5" />
            </button>
          ) : undefined
        }
      />
    </div>
  );
}

const digits = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : undefined);
interface Row {
  on: boolean;
  price: string;
  free: string;
  from: string;
  to: string;
}
interface Draft {
  kind: AreaKind;
  countries: string[];
  except: string[];
  cities: string[];
  regions: string[];
  postcodes: string[];
  rows: Record<string, Row>;
}
const EMPTY: Row = { on: false, price: '', free: '', from: '', to: '' };
function draftOf(area: DeliveryArea | undefined, methods: DeliveryMethod[], start?: Partial<Draft>): Draft {
  const rows = Object.fromEntries(
    methods.map((m, i) => {
      const x = area?.methods[m.id];
      return [m.id, x ? { on: true, price: String(x.price), free: x.freeOver === undefined ? '' : String(x.freeOver), from: String(x.days[0]), to: String(x.days[1]) } : { ...EMPTY, on: !area && i === 0 }];
    }),
  );
  return {
    kind: area ? areaKind(area) : 'countries',
    countries: area && area.countries !== '*' ? area.countries : [],
    except: area?.except ?? [],
    cities: area?.cities ?? [],
    regions: area?.regions ?? [],
    postcodes: area?.postcodes ?? [],
    rows,
    ...start,
  };
}
/** What is wrong with the terms of one way to deliver, by field. */
function rowProblems(row: Row): Partial<Record<'price' | 'free' | 'days', string>> {
  if (!row.on) return {};
  const [price, free, from, to] = [digits(row.price), digits(row.free), digits(row.from), digits(row.to)];
  const { amount, days } = areaLimits;
  return {
    ...(price === undefined || price > amount ? { price: 'areas.wrong.price' } : {}),
    ...(row.free.trim() && (!free || free > amount) ? { free: 'areas.wrong.free' } : {}),
    ...(from === undefined || to === undefined || to > days ? { days: 'areas.wrong.days' } : from > to ? { days: 'areas.wrong.order' } : {}),
  };
}

export function AreaEditor({ area, start, values, icons, regions, i18n, onSave, onRemove, onClose }: {
  /** Missing for a new one. */
  area?: DeliveryArea;
  /** The country a new one is for. */
  start?: string;
  values: Values;
  icons: Icons;
  regions?: Regions;
  i18n: I18n;
  onSave: (values: Partial<Values>, id: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { t, l, country } = i18n;
  const areas = values['shipping.areas'];
  const methods = values['shipping.methods'];
  const [draft, setDraft] = useState(() => draftOf(area, methods, start ? { countries: [start] } : undefined));
  const [left, setLeft] = useState<string[]>([]);
  const [tried, setTried] = useState(0);
  const [error, setError] = useState('');
  const head = useRef<HTMLFormElement>(null);
  useEffect(() => head.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), []);
  const set = (more: Partial<Draft>) => (setDraft((d) => ({ ...d, ...more })), setError(''));
  const setRow = (id: string, more: Partial<Row>) => set({ rows: { ...draft.rows, [id]: { ...draft.rows[id]!, ...more } } });
  const others = areas.filter((a) => a.id !== area?.id);
  const world = others.some((a) => areaKind(a) === 'world');
  const kinds: AreaKind[] = area && areaKind(area) === 'world' ? ['world'] : ['countries', 'part', ...(!area && !world ? (['world'] as const) : [])];
  const one = draft.countries[0];
  const part = draft.cities.length + draft.regions.length + draft.postcodes.length;
  const where = draft.kind === 'world' ? undefined : !one ? t('areas.wrong.country') : draft.kind === 'part' && !part ? t('areas.wrong.part') : undefined;
  const served = methods.some((m) => draft.rows[m.id]!.on);
  const currency = <span class="pr-3 text-label-m text-on-surface-variant">{shop.currency}</span>;

  const addCountry = (code: string) => {
    if (draft.kind === 'part') return set({ countries: [code], cities: [], regions: [], postcodes: [] });
    const owner = ownerOf(code, areas, area?.id);
    if (owner?.only) {
      haptic([30, 40, 30]);
      return setError(t('areas.wrong.own', { country: country(code) }));
    }
    set({ countries: [...draft.countries, code] });
  };
  const addPlace = (key: 'cities' | 'postcodes') => (text: string) => {
    const value = key === 'postcodes' ? postcodeStart(text) : text.replace(/\s+/g, ' ');
    if (key === 'postcodes' && !/^[A-Z0-9]{1,10}$/.test(value)) return t('areas.wrong.postcode');
    if (draft[key].length >= areaLimits.parts) return t('areas.wrong.most', { max: areaLimits.parts });
    const other = one && placeTaken(key, value, one, areas, area?.id);
    if (other) return t('areas.wrong.taken', { place: value, area: areaName(other, i18n, regions) });
    // Several can be added at once, so each goes after the one before it.
    setDraft((d) => (d[key].some((x) => fold(x) === fold(value)) ? d : { ...d, [key]: [...d[key], value] }));
    setError('');
    return undefined;
  };
  const save = (e: Event) => {
    e.preventDefault();
    const wrong = !!where || methods.some((m) => Object.keys(rowProblems(draft.rows[m.id]!)).length > 0);
    const refuse = (text: string) => {
      setError(text);
      setTried((n) => n + 1);
      haptic([30, 40, 30]);
    };
    if (wrong) return refuse(where ?? t('areas.wrong.some'));
    const places = {
      countries: draft.kind === 'world' ? ('*' as const) : draft.countries,
      ...(draft.kind === 'world' && draft.except.length ? { except: draft.except } : {}),
      ...(draft.kind === 'part' ? { ...(draft.cities.length ? { cities: draft.cities } : {}), ...(draft.regions.length ? { regions: draft.regions } : {}), ...(draft.postcodes.length ? { postcodes: draft.postcodes } : {}) } : {}),
    };
    const terms = Object.fromEntries(
      methods.flatMap((m) => {
        const r = draft.rows[m.id]!;
        return r.on ? [[m.id, { price: Number(r.price), ...(r.free.trim() ? { freeOver: Number(r.free) } : {}), days: [Number(r.from), Number(r.to)] as [number, number] }]] : [];
      }),
    );
    const made = { id: '', ...places, methods: terms };
    const kept = { ...made, id: area?.id ?? newId(areaName(made, { ...i18n, country: (c) => c }, regions, 1), areas.map((a) => a.id)) };
    const list = check('shipping.areas', placeArea(areas, kept));
    if (!list) return refuse(t('areas.wrong.some'));
    const all = Object.fromEntries(Object.entries(regions ?? {}).map(([c, rows]) => [c, (rows ?? []).map(([code]) => code!)]));
    if (!fits({ ...values, 'shipping.areas': list }, regions && all)) return refuse(t('areas.wrong.home', { country: country(shop.country) }));
    haptic([10, 40, 10]);
    onSave({ 'shipping.areas': list }, kept.id);
  };
  const gone = area && withoutArea(values, area.id);
  /** Where its addresses go once it is not there any more. */
  const next = area && gone ? areaFor(exampleIn(area, areas), gone['shipping.areas']) : undefined;
  const after = next && Object.keys(next.methods).length ? next : undefined;
  const list = one ? regions?.[one] : undefined;

  return (
    <form ref={head} noValidate onSubmit={save} aria-label={area ? areaName(area, i18n, regions) : t('areas.add')} class="@container flex animate-rise-in scroll-mt-24 flex-col gap-5 rounded-[1.25rem] border border-brand p-4 sm:p-5">
      <div class="flex items-center justify-between gap-3">
        <h3 class="font-display text-title-l leading-tight">{area ? areaName(area, i18n, regions) : t('areas.add')}</h3>
        <button type="button" data-ripple aria-label={t('common.cancel')} data-tooltip={t('common.cancel')} onClick={onClose} class="state-layer grid size-11 shrink-0 place-items-center rounded-full">
          <SvgIcon name="close-rounded" class="size-5" />
        </button>
      </div>

      <fieldset class="flex min-w-0 flex-col gap-3">
        <legend class="mb-3 text-body-l font-medium">{t('areas.where')}</legend>
        {kinds.length > 1 && <Segments value={draft.kind} label={t('areas.where')} options={kinds.map((id) => ({ id, label: t(`areas.kind.${id}`) }))} onChange={(kind) => set({ kind, ...(kind === 'part' ? { countries: draft.countries.slice(0, 1) } : {}) })} />}
        <p class="text-body-m text-on-surface-variant">{t(`areas.kind.${draft.kind}Text`)}</p>
        {draft.kind === 'countries' && (
          <>
            {draft.countries.length > 0 && (
              <ul class="flex flex-wrap gap-2">
                {draft.countries.map((c) => (
                  <Tag key={c} lead={<Flag code={c} size="size-6" />} label={t('areas.takeOut', { place: country(c) })} onRemove={() => set({ countries: draft.countries.filter((x) => x !== c) })}>
                    {country(c)}
                  </Tag>
                ))}
              </ul>
            )}
            <CountrySearch i18n={i18n} label={t('areas.addCountry')} without={draft.countries} detail={(c) => {
              const owner = ownerOf(c, areas, area?.id);
              return owner && t('areas.isIn', { area: areaName(owner.area, i18n, regions, 1) });
            }} onPick={addCountry} />
          </>
        )}
        {draft.kind === 'world' && (
          <>
            {draft.except.length > 0 && (
              <ul class="flex flex-wrap gap-2">
                {draft.except.map((c) => (
                  <Tag key={c} lead={<Flag code={c} size="size-6" />} label={t('areas.takeBack', { place: country(c) })} onRemove={() => set({ except: draft.except.filter((x) => x !== c) })}>
                    {country(c)}
                  </Tag>
                ))}
              </ul>
            )}
            <CountrySearch i18n={i18n} label={t('areas.addExcept')} without={draft.except} onPick={(c) => set({ except: [...draft.except, c] })} />
          </>
        )}
        {draft.kind === 'part' && (
          <>
            {one ? <CountryPicker i18n={i18n} label={t('address.country')} value={one} onChange={addCountry} currencies={false} /> : <CountrySearch i18n={i18n} label={t('address.country')} without={[]} onPick={addCountry} />}
            {one && (
              <div class="flex animate-fade-in flex-col gap-3">
                {part > 0 && (
                  <ul class="flex flex-wrap gap-2">
                    {(['cities', 'regions', 'postcodes'] as const).flatMap((key) =>
                      draft[key].map((x) => {
                        const said = key === 'regions' ? (list?.find((r) => r[0] === x)?.[1] ?? x) : key === 'postcodes' ? `${x}…` : x;
                        return (
                          <Tag key={`${key}${x}`} label={t('areas.takeOut', { place: said })} onRemove={() => set({ [key]: draft[key].filter((y) => y !== x) })}>
                            {said}
                          </Tag>
                        );
                      }),
                    )}
                  </ul>
                )}
                <div class="grid gap-3 @xl:grid-cols-2">
                  <Adder key={`c${one}`} label={t('areas.addCity')} hint={t('areas.addCityHint')} onAdd={addPlace('cities')} />
                  {writes(one, 'postalCode') && <Adder key={`p${one}`} capitals label={t('areas.addPostcode')} hint={t('areas.addPostcodeHint')} onAdd={addPlace('postcodes')} />}
                  {writes(one, 'region') && list && (
                    <SelectField
                      label={t('areas.addRegion')}
                      value=""
                      i18n={i18n}
                      placeholder={t('address.choose')}
                      options={list.filter(([code]) => !draft.regions.includes(code!) && !placeTaken('regions', code!, one, areas, area?.id)).map(([code, name]) => ({ value: code!, label: name! }))}
                      onChange={(code) => code && set({ regions: [...draft.regions, code] })}
                    />
                  )}
                </div>
              </div>
            )}
          </>
        )}
        <Reveal open={tried > 0 && !!where}>
          <p role={tried > 0 && where ? 'alert' : undefined} class="text-body-m text-error">
            {where}
          </p>
        </Reveal>
      </fieldset>

      <fieldset class="flex min-w-0 flex-col gap-3">
        <legend class="mb-3 text-body-l font-medium">{t('areas.how')}</legend>
        {methods.map((m) => {
          const row = draft.rows[m.id]!;
          const wrong = rowProblems(row);
          const shown = (key: keyof typeof wrong) => ((tried > 0 || left.includes(m.id + key)) && wrong[key] ? t(wrong[key]!, { max: areaLimits.days }) : undefined);
          const leave = (key: keyof typeof wrong) => () => setLeft((now) => [...now, m.id + key]);
          const field = { inputMode: 'numeric', autoComplete: 'off', maxLength: 8 } as const;
          return (
            <div key={m.id} class="@container flex flex-col gap-1 rounded-2xl bg-surface-container-low p-4">
              <div class="flex items-center gap-3">
                <SvgIcon body={icons[m.icon]} class="size-6 shrink-0 text-on-surface-variant" />
                <span class="min-w-0 flex-1 text-body-l font-medium">{l(m.label)}</span>
                <Switch checked={row.on} label={l(m.label)} onChange={(on) => setRow(m.id, { on })} />
              </div>
              <Reveal open={row.on}>
                <div class="grid gap-3 pt-4 @lg:grid-cols-2">
                  <Field {...field} label={t('areas.price')} value={row.price} trailing={currency} hint={digits(row.price) === 0 ? t('areas.priceFree') : undefined} error={shown('price')} shake={wrong.price ? tried : 0} onBlur={leave('price')} onInput={(price) => setRow(m.id, { price })} />
                  <Field {...field} label={t('areas.free')} value={row.free} trailing={currency} error={shown('free')} shake={wrong.free ? tried : 0} onBlur={leave('free')} onInput={(free) => setRow(m.id, { free })} />
                  <div class="grid grid-cols-2 gap-3 @lg:col-span-2">
                    <Field {...field} maxLength={3} label={t('areas.from')} value={row.from} shake={wrong.days ? tried : 0} onInput={(from) => setRow(m.id, { from })} />
                    <Field {...field} maxLength={3} label={t('areas.to')} value={row.to} shake={wrong.days ? tried : 0} onBlur={leave('days')} onInput={(to) => setRow(m.id, { to })} />
                    <p role={shown('days') ? 'alert' : undefined} class={`col-span-2 -mt-1.5 px-4 text-body-s ${shown('days') ? 'text-error' : 'text-on-surface-variant'}`}>
                      {shown('days') ?? t('areas.daysHint')}
                    </p>
                  </div>
                </div>
              </Reveal>
            </div>
          );
        })}
        {!served && <Notice>{t('areas.noneServed')}</Notice>}
      </fieldset>

      {error && <Notice tone="error">{error}</Notice>}
      <div class="flex flex-wrap items-center justify-between gap-3">
        {area ? (
          gone ? (
            <AskFirst
              label={t('areas.remove')}
              question={[after ? t('areas.removeTo', { area: areaName(after, i18n, regions) }) : t('areas.removeNone'), gone['payments.methods'] && gone['payments.methods'].length < values['payments.methods'].length ? t('areas.removeCash') : ''].filter(Boolean).join(' ')}
              keep={t('common.cancel')}
              yes={t('areas.remove')}
              onYes={onRemove}
            />
          ) : (
            <p class="max-w-prose text-body-m text-on-surface-variant">{t('areas.cannotRemove', { country: country(shop.country) })}</p>
          )
        ) : (
          <span />
        )}
        <Button type="submit" variant="inverse" class="rounded-full max-sm:w-full">
          {t(area ? 'areas.done' : 'areas.add')}
        </Button>
      </div>
    </form>
  );
}

/** Every country that is not chosen yet; picking one adds it. */
function CountrySearch({ i18n, label, without, detail, onPick }: { i18n: I18n; label: string; without: string[]; detail?: (code: string) => string | undefined; onPick: (code: string) => void }) {
  const { t } = i18n;
  return (
    <SelectField
      label={label}
      value=""
      i18n={i18n}
      placeholder={t('areas.pickCountry')}
      icon="public-rounded"
      required
      options={COUNTRIES.filter((c) => !without.includes(c))
        .map((c) => ({ value: c, label: i18n.country(c), lead: <Flag code={c} />, find: [c], detail: detail?.(c) }))
        .filter((o) => o.label !== o.value)
        .sort((a, b) => a.label.localeCompare(b.label, i18n.intl))}
      onChange={(c) => c && onPick(c)}
      finder={{ label: t('picker.country.search'), placeholder: t('picker.country.placeholder'), none: (query) => t('picker.country.none', { query }), count: (count) => t('picker.country.count', { count }), icon: 'public-rounded' }}
    />
  );
}

/** One area: where it is, and what each way there costs. */
export function AreaCard({ area, areas, methods, here, icons, regions, i18n, onEdit }: { area: DeliveryArea; areas: DeliveryArea[]; methods: DeliveryMethod[]; /** The address being tried is in it. */ here: boolean; icons: Icons; regions?: Regions; i18n: I18n; onEdit: () => void }) {
  const { t, l, money, country } = i18n;
  const cash = (n: number) => money(String(n), shop.currency);
  const own = methods.filter((m) => area.methods[m.id]);
  const name = areaName(area, i18n, regions);
  const kind = areaKind(area);
  const land = kind === 'world' ? '' : country(area.countries[0]!);
  const under =
    kind === 'world'
      ? area.except
        ? t('areas.exceptCount', { count: area.except.length })
        : t('areas.world.all')
      : kind === 'part'
        ? name.startsWith(land)
          ? t('areas.kind.part')
          : land
        : area.countries.length > 1
          ? t('areas.countries', { count: area.countries.length })
          : t(areas.some((a) => areaKind(a) === 'part' && a.countries[0] === area.countries[0]) ? 'areas.rest' : 'areas.whole');
  return (
    <article id={`area-${area.id}`} class={`flex h-full scroll-mt-24 flex-col gap-3.5 rounded-[1.25rem] border p-4 transition-[border-color,box-shadow] duration-(--duration-effects) ${here ? 'border-brand shadow-[0_10px_30px_-18px_var(--color-brand)]' : 'border-outline-variant/60'}`}>
      <div class="flex items-start gap-3">
        <Flags area={area} />
        <span class="flex min-w-0 flex-1 flex-col">
          <h3 class="text-title-m leading-snug font-medium wrap-anywhere">{name}</h3>
          <span class="text-body-m text-on-surface-variant" data-tooltip={kind === 'world' && area.except ? area.except.map(country).join(', ') : kind === 'countries' && area.countries.length > 3 ? (area.countries as string[]).map(country).join(', ') : undefined}>
            {under}
          </span>
        </span>
        <button type="button" data-ripple onClick={onEdit} aria-label={t('areas.edit', { area: name })} data-tooltip={t('common.edit')} class="state-layer press-morph -mt-1 -mr-1 grid size-11 shrink-0 place-items-center rounded-full border border-outline-variant">
          <SvgIcon name="edit-outline-rounded" class="size-5" />
        </button>
      </div>
      {own.length ? (
        <ul class="flex flex-col gap-3">
          {own.map((m) => {
            const x = area.methods[m.id]!;
            return (
              <li key={m.id} class="flex items-start gap-3 text-body-m">
                <SvgIcon body={icons[m.icon]} class="mt-px size-5 shrink-0 text-on-surface-variant" />
                <span class="flex min-w-0 flex-1 flex-col">
                  <span>{l(m.label)}</span>
                  <span class="text-on-surface-variant">
                    {x.days[0] === x.days[1] ? t('areas.workingDays', { count: x.days[1] }) : t('checkout.days', { from: x.days[0], to: x.days[1] })}
                    {x.freeOver !== undefined && <span class="block">{t('checkout.freeOver', { amount: cash(x.freeOver) })}</span>}
                  </span>
                </span>
                <span class="shrink-0 font-display text-title-m whitespace-nowrap lining-nums tabular-nums">{x.price ? cash(x.price) : t('checkout.free')}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p class="flex items-center gap-2 text-body-m text-on-surface-variant">
          <SvgIcon name="block-rounded" class="size-5 shrink-0" />
          {t('areas.notServed')}
        </p>
      )}
    </article>
  );
}
