// Where customers can come and when, in the settings: the week is set one day
// at a time, or copied from one day to others. Beside it, what the About page
// shows (about-visuals.tsx).
import { useState } from 'preact/hooks';
import { dayName, minutesOf, spanName, timeName, withBreak, written } from '@/lib/hours';
import { LOCALES } from '@/lib/i18n';
import { icons as builtIn } from '@/lib/icons';
import { check, hourLimits, lineFits, placeFields } from '@/lib/settings';
import { type ShopHours, type ShopPlace, type Span } from '@/lib/shop';
import type { ZoneGroup } from '@/lib/zones';
import { doorSign, Facade, Lamp, openingNow, openingText, useNow, Week } from './about-visuals';
import { Field, haptic, Reveal, Switch } from './fields';
import { SelectField } from './picker';
import { LINK, type Editor } from './settings-page';
import { Beside, Stage } from './stage';
import { SvgIcon } from './SvgIcon';
import { ChoiceCard, ToolButton } from './ui';

export interface PlaceProps {
  /** The clocks of the shop's country (src/lib/zones.ts). */
  zones: ZoneGroup[];
  /** For the windows of its picture. */
  windows: string[];
}

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const TIMES = Array.from({ length: (24 * 60) / hourLimits.step + 1 }, (_, i) => written(i * hourLimits.step));
/** A first guess for a day that opens, when no other day can be followed. */
const USUAL: Span[] = [['09:00', '18:00']];

/** One day: closed, or its times; they are changed in place. */
function Day({ day, spans, open, onOpen, onChange, onCopy, i18n }: { day: number; spans: Span[]; open: boolean; onOpen: () => void; onChange: (spans: Span[]) => void; /** To every day that is open. */ onCopy: () => void; i18n: Editor['i18n'] }) {
  const { t, intl } = i18n;
  const name = dayName(day, intl);
  const set = (i: number, part: 0 | 1, time: string) => {
    const next = spans.map((s, n) => (n === i ? ((part ? [s[0], time] : [time, s[1]]) as Span) : s));
    // Opening later than it closes moves the closing along.
    const [from, to] = next[i]!;
    if (minutesOf(from) >= minutesOf(to)) next[i] = part ? [written(Math.max(0, minutesOf(to) - hourLimits.step)), to] : [from, written(Math.min(24 * 60, minutesOf(from) + hourLimits.step))];
    onChange(next);
  };
  const choices = (current: string, part: 0 | 1) => [...new Set([...TIMES.slice(part, part ? undefined : -1), current])].sort().map((x) => ({ value: x, label: x === '24:00' ? t('settings.hours.midnight') : timeName(x, intl) }));
  const cut = spans.length > 0 && spans.length < hourLimits.spans ? withBreak(spans.at(-1)!) : undefined;
  const touching = spans.some((s, i) => i > 0 && minutesOf(s[0]) <= minutesOf(spans[i - 1]![1]));
  return (
    <li class={`rounded-2xl border transition-colors duration-(--duration-effects) ${open ? 'border-outline bg-surface-container-low' : 'border-outline-variant/60'}`}>
      <div class="flex items-center gap-2 pr-3">
        <button type="button" aria-expanded={open} disabled={!spans.length} onClick={onOpen} class="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-2xl py-2 pl-4 text-left">
          <span class="w-22 shrink-0 text-body-l font-medium first-letter:uppercase">{name}</span>
          <span class={`flex min-w-0 flex-1 flex-col text-body-m tabular-nums ${spans.length ? '' : 'text-on-surface-variant'}`}>
            {spans.length ? spans.map((s, i) => <span key={i}>{spanName(s, intl)}</span>) : t('hours.closed')}
          </span>
          {spans.length > 0 && <SvgIcon name="expand-more-rounded" class={`size-5 shrink-0 text-on-surface-variant transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open ? 'rotate-180' : ''}`} />}
        </button>
        <Switch
          checked={spans.length > 0}
          label={t('settings.hours.dayOpen', { day: name })}
          onChange={(on) => {
            onChange(on ? USUAL : []);
            haptic(8);
          }}
        />
      </div>
      <Reveal open={open && spans.length > 0}>
        <div class="flex flex-col gap-3 px-4 pt-1 pb-4">
          {spans.map(([from, to], i) => (
            <div key={i} class="grid animate-rise-in grid-cols-[repeat(2,minmax(0,1fr))_auto] items-start gap-2">
              <SelectField label={t('settings.hours.from')} value={from} options={choices(from, 0)} onChange={(v) => set(i, 0, v)} i18n={i18n} />
              <SelectField label={t('settings.hours.to')} value={to} options={choices(to, 1)} onChange={(v) => set(i, 1, v)} i18n={i18n} />
              <span class="grid h-14 w-10 place-items-center">
                {spans.length > 1 && <ToolButton icon="delete-outline-rounded" label={t('settings.hours.remove')} onClick={() => onChange(spans.filter((_, n) => n !== i))} />}
              </span>
            </div>
          ))}
          <Reveal open={touching}>
            <p role={touching ? 'alert' : undefined} class="text-body-m text-error">{t('settings.hours.touching')}</p>
          </Reveal>
          <div class="flex flex-wrap gap-x-4">
            {cut && (
              <button type="button" data-ripple class={LINK} onClick={() => onChange([...spans.slice(0, -1), ...cut])}>
                {t('settings.hours.break')}
              </button>
            )}
            {!touching && (
              <button type="button" data-ripple class={LINK} onClick={() => (onCopy(), haptic(8))}>
                {t('settings.hours.copy')}
              </button>
            )}
          </div>
        </div>
      </Reveal>
    </li>
  );
}

function Hours({ values, keep, i18n, zones }: Editor & PlaceProps) {
  const { t } = i18n;
  const field = 'shop.hours';
  const [week, setWeek] = useState<Span[][]>(values[field]?.days ?? DAYS.map(() => []));
  const [zone, setZone] = useState(values[field]?.zone ?? '');
  const [open, setOpen] = useState<number>();
  const change = (days: Span[][], clock = zone) => {
    setWeek(days);
    // With several clocks in the country, the shop's own is part of its hours.
    const hours: ShopHours = { days, ...(zones.length > 1 ? { zone: clock || zones[0]!.id } : {}) };
    keep(field, days.some((d) => d.length) ? hours : null);
  };
  const some = week.some((d) => d.length);
  return (
    <div class="flex flex-col gap-3">
      <h3 class="text-body-l font-medium">{t(values['shop.place']?.visits === 'online' ? 'about.answers' : 'about.hours')}</h3>
      {!some && (
        <div class="flex flex-col items-start gap-3 rounded-2xl border border-dashed border-outline-variant p-4">
          <p class="text-body-m">{t('settings.hours.none')}</p>
          <button type="button" data-ripple class="state-layer press-morph inline-flex h-11 items-center gap-2 rounded-full bg-secondary-container px-4 text-label-l font-medium text-on-secondary-container" onClick={() => (change(DAYS.map((d) => (d < 5 ? USUAL : []))), setOpen(0))}>
            <SvgIcon name="add-rounded" class="size-5" />
            {t('settings.hours.start')}
          </button>
        </div>
      )}
      <ul class="flex flex-col gap-2">
        {week.map((spans, i) => (
          <Day
            key={i}
            day={i}
            spans={spans}
            open={open === i}
            onOpen={() => setOpen(open === i ? undefined : i)}
            onChange={(next) => {
              // A day that opens takes the times of the one before it that is.
              const before = !spans.length && next === USUAL ? [...week.slice(0, i)].reverse().find((d) => d.length) : undefined;
              change(week.map((d, n) => (n === i ? (before ?? next) : d)));
              if (!spans.length) setOpen(i);
            }}
            onCopy={() => change(week.map((d) => (d.length ? spans : d)))}
            i18n={i18n}
          />
        ))}
      </ul>
      {zones.length > 1 && some && (
        <SelectField
          label={t('settings.hours.zone')}
          icon="public-rounded"
          value={zone || zones[0]!.id}
          options={zones.map((z) => ({ value: z.id, label: z.cities.slice(0, 3).join(', '), find: z.cities }))}
          hint={t('settings.hours.zoneText')}
          onChange={(id) => (setZone(id), change(week, id))}
          i18n={i18n}
        />
      )}
    </div>
  );
}

export function PlaceSection(props: Editor & PlaceProps) {
  const { values, keep, leave, shake, i18n, zones, windows } = props;
  const { t, intl, locale } = i18n;
  const field = 'shop.place';
  const language = new Intl.DisplayNames([intl], { type: 'language' });
  const start = values[field];
  const [place, setPlace] = useState<ShopPlace | null>(start);
  const [near, setNear] = useState<Record<string, string>>(Object.fromEntries(LOCALES.map(({ id }) => [id, typeof start?.landmark === 'string' ? start.landmark : (start?.landmark?.[id] ?? '')])));
  const [other, setOther] = useState(!!start?.address);
  const [left, setLeft] = useState<string[]>([]);
  const now = useNow();
  const change = (more: Partial<ShopPlace>, later = true) => {
    const next = { visits: 'welcome', ...place, ...more } as ShopPlace;
    setPlace(next);
    keep(field, next, later);
  };
  const seen = (id: string) => left.includes(id) || shake > 0;
  const leaving = (id: string) => () => (setLeft((all) => [...all, id]), leave(field));
  const told = Object.values(near).some((x) => x.trim());
  const point = place?.point ?? '';
  const pointWrong = !!point.trim() && !lineFits(placeFields.point, point);
  const address = place?.address ?? [''];
  const online = place?.visits === 'online';
  // Only what could be published is drawn.
  const hours = values['shop.hours'];
  const zone = hours?.zone ?? zones[0]?.id ?? 'UTC';
  const opening = openingNow(hours, zone, now);
  const open = opening && opening.state !== 'closed';
  const stage = (
    <Stage label={t('settings.sees')}>
      <div class="lux-stats flex flex-col gap-4 overflow-clip rounded-2xl px-5 pt-4 text-on-surface scheme-dark">
        <p class="min-h-6 text-body-m font-medium" aria-live="polite">
          {opening ? <Lamp on={!!open}>{openingText(opening, online, i18n)}</Lamp> : t('settings.hours.unsaid')}
        </p>
        <Facade open={hours ? !!open : undefined} sign={doorSign(opening, online, i18n)} photos={windows} />
      </div>
      {hours && check('shop.hours', hours) && (
        <div class="rounded-2xl bg-surface p-2">
          <Week hours={hours} zone={zone} now={now} i18n={i18n} />
        </div>
      )}
    </Stage>
  );
  return (
    <Beside stage={stage}>
      <fieldset class="flex flex-col gap-2">
        <legend class="mb-2 text-body-l font-medium">{t('settings.place.visits')}</legend>
        <div class="grid gap-2 @xl:grid-cols-2">
          {(['welcome', 'online'] as const).map((id) => (
            <ChoiceCard
              key={id}
              name="visits"
              value={id}
              checked={place?.visits === id}
              onPick={() => (id === 'online' ? (setPlace({ visits: id }), keep(field, { visits: id })) : change({ visits: id, ...(told ? { landmark: near } : {}) }, false))}
              icon={builtIn[id === 'online' ? 'public-rounded' : 'storefront-outline-rounded']}
              title={t(`settings.place.${id}`)}
              detail={t(`settings.place.${id}Text`)}
            />
          ))}
        </div>
      </fieldset>
      <Reveal open={place?.visits === 'welcome'}>
        <div class="flex flex-col gap-3 pt-1">
          {LOCALES.map(({ id }) => (
            <Field
              key={id}
              label={LOCALES.length > 1 ? t('settings.inLanguage', { what: t('settings.place.landmark'), language: language.of(id) ?? id }) : t('settings.place.landmark')}
              icon="directions-outline-rounded"
              value={near[id]!}
              maxLength={placeFields.landmark.max}
              autoComplete="off"
              hint={id === locale ? t('settings.place.landmarkText') : undefined}
              error={told && !near[id]!.trim() && seen(id) ? t('settings.textMissing') : undefined}
              shake={told && !near[id]!.trim() ? shake : 0}
              onInput={(v) => {
                const next = { ...near, [id]: v };
                setNear(next);
                change({ landmark: next });
              }}
              onBlur={leaving(id)}
            />
          ))}
          <Field
            label={t('settings.place.point')}
            icon="location-on-outline-rounded"
            value={point}
            maxLength={placeFields.point.max}
            autoComplete="off"
            hint={t('settings.place.pointText')}
            error={pointWrong && seen('point') ? t('settings.place.pointWrong') : undefined}
            shake={pointWrong ? shake : 0}
            onInput={(v) => change({ point: v })}
            onBlur={leaving('point')}
          />
          <div class="flex items-center justify-between gap-4 rounded-2xl border border-outline-variant/60 px-4 py-3">
            <span class="text-body-l">{t('settings.place.other')}</span>
            <Switch
              checked={other}
              label={t('settings.place.other')}
              onChange={(on) => {
                setOther(on);
                change({ address: on ? [''] : undefined }, false);
              }}
            />
          </div>
          <Reveal open={other}>
            <div class="flex flex-col gap-3 pt-1">
              {address.map((value, i) => (
                <Field
                  key={i}
                  label={t('settings.business.address', { number: i + 1 })}
                  icon="location-on-outline-rounded"
                  value={value}
                  maxLength={placeFields.address.max}
                  autoComplete="off"
                  error={!i && seen('address') && !address.some((x) => x.trim()) ? t('settings.place.otherMissing') : undefined}
                  onInput={(v) => change({ address: address.map((x, n) => (n === i ? v : x)) })}
                  onBlur={leaving('address')}
                />
              ))}
              {address.length < placeFields.address.most && (
                <button type="button" data-ripple class={LINK} onClick={() => setPlace({ ...place!, address: [...address, ''] })}>
                  {t('settings.business.addLine')}
                </button>
              )}
            </div>
          </Reveal>
        </div>
      </Reveal>
      <Hours {...props} />
    </Beside>
  );
}
