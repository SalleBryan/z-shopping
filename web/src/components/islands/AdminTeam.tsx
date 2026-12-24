// Who works in the shop. An owner invites people, gives each one a role and
// takes it back; the platform's own people can only name a shop's first owner.
// Each person is a card that opens on what can be changed about them. The
// rules are in src/lib/staff.ts, and the platform's API checks them again.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { TeamAction } from '@/lib/console';
import { createI18n, type I18n } from '@/lib/i18n';
import { nameOf, type Place } from '@/lib/places';
import { hasFeature } from '@/lib/plan';
import { shop } from '@/lib/shop';
import { inviteDays, inviteEnds, onlyOwner, permissions, platformRole, roleById, roleLabel, roles, supportDays, type Person, type Team, type TeamChange } from '@/lib/staff';
import { ConsoleHead, Doorstep, Monogram, useDoor, type Inside } from './console-ui';
import { Field, Reveal, Switch, haptic } from './fields';
import type { StatusIcons } from './orders-ui';
import { SelectField } from './picker';
import { Beside } from './stage';
import { SvgIcon } from './SvgIcon';
import { Door, Doors, DoorsInShort, Letter } from './team-visuals';
import { AskFirst, Button, Chip, ChoiceCard, IconCircle, Notice, Spinner, ToolButton } from './ui';

const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]+\.[^\s@<>"]{2,}$/;
const CARD = 'flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 sm:p-5';
const LABEL = 'text-label-m tracking-[0.2em] text-on-surface-variant uppercase';
/** Does it, and says whether it was done. */
type Act = (action: TeamAction, about?: string) => Promise<boolean>;

/** One role, and what this person is given on top of it. */
function RolePick({ name, role, extra, only, icons, i18n: { t, l }, onChange }: { name: string; role: string; extra: string[]; only?: string; icons: StatusIcons; i18n: I18n; onChange: (role: string, extra: string[]) => void }) {
  const may = roleById(role)?.may ?? [];
  return (
    <div class="flex flex-col gap-3">
      <div role="radiogroup" aria-label={t('team.role')} class="grid gap-2 @lg:grid-cols-2">
        {roles
          .filter((r) => !only || r.id === only)
          .map((r) => (
            <ChoiceCard key={r.id} name={name} value={r.id} checked={role === r.id} onPick={() => onChange(r.id, extra.filter((e) => r.may.includes(e)))} icon={icons[r.icon]} title={l(r.label)} detail={l(r.text)} />
          ))}
      </div>
      {may.map((id) => {
        const label = l(permissions.find((p) => p.id === id)?.label);
        return (
          <div key={id} class="flex animate-rise-in items-center justify-between gap-4 rounded-2xl border border-outline-variant/60 px-4 py-3">
            <span class="flex flex-col">
              <span class="text-body-l font-medium">{label}</span>
              <span class="text-body-m text-on-surface-variant">{t(`team.extra.${id}`)}</span>
            </span>
            <Switch checked={extra.includes(id)} label={label} onChange={(on) => onChange(role, on ? [...extra, id] : extra.filter((e) => e !== id))} />
          </div>
        );
      })}
    </div>
  );
}

/** Someone who packs can be kept to one place of the shop, when it has several. */
function WorksIn({ role, place, places, i18n, onChange }: { role: string; place: string; places: Place[]; i18n: I18n; onChange: (place: string) => void }) {
  const { t } = i18n;
  if (places.length < 2 || !roleById(role)?.onePlace) return null;
  const gone = !!place && !places.some((p) => p.id === place);
  return (
    <div class="animate-rise-in">
      <SelectField
        label={t('team.place')}
        icon="warehouse-outline-rounded"
        value={place}
        options={[{ value: '', label: t('team.place.all') }, ...places.map((p) => ({ value: p.id, label: nameOf(places, p.id, t) }))]}
        placeholder={t('places.closed')}
        hint={t(place ? 'team.place.hint' : 'team.place.allHint')}
        error={gone ? t('team.place.gone') : undefined}
        onChange={onChange}
        i18n={i18n}
      />
    </div>
  );
}

function InviteForm({ start, only, places, busy, icons, i18n, act, onClose }: { start: string; only?: string; places: Place[]; busy: boolean; icons: StatusIcons; i18n: I18n; act: Act; onClose?: () => void }) {
  const { t, locale } = i18n;
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState(start);
  const [extra, setExtra] = useState<string[]>([]);
  const [place, setPlace] = useState('');
  const [left, setLeft] = useState({ name: false, email: false });
  const [shake, setShake] = useState(0);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  const wrong = {
    name: name.trim() ? '' : t('team.nameMissing'),
    email: EMAIL.test(email.trim()) ? '' : t(email.trim() ? 'auth.error.emailFormat' : 'team.emailMissing'),
  };
  const field = (id: keyof typeof wrong) => ({ onBlur: () => setLeft((now) => ({ ...now, [id]: true })), error: left[id] && wrong[id] ? wrong[id] : undefined, valid: left[id] && !wrong[id], shake: wrong[id] ? shake : 0 });
  const submit = async (e: Event) => {
    e.preventDefault();
    if (wrong.name || wrong.email) {
      setLeft({ name: true, email: true });
      setShake((n) => n + 1);
      return haptic([30, 40, 30]);
    }
    if (await act({ do: 'invite', name: name.trim(), email: email.trim(), role, extra, ...(place && roleById(role)?.onePlace ? { place } : {}), locale }, name.trim())) onClose?.();
  };
  return (
    <form noValidate onSubmit={submit} aria-labelledby="invite-title" class="@container flex animate-rise-in flex-col gap-4 rounded-[1.75rem] bg-surface-container-low p-4 sm:p-5">
      <div class="flex items-start justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h2 id="invite-title" class="font-display text-headline-s leading-tight">
            {t(only ? 'team.invite.owner' : 'team.invite')}
          </h2>
          <p class="text-body-m text-on-surface-variant">{t('team.invite.text', { days: inviteDays })}</p>
        </div>
        {onClose && (
          <span class="shrink-0">
            <ToolButton icon="close-rounded" label={t('common.close')} onClick={onClose} />
          </span>
        )}
      </div>
      <Beside
        stage={
          <div class="flex flex-col gap-3">
            <Letter name={name} i18n={i18n} />
            <Doors role={role} extra={extra} icons={icons} i18n={i18n} />
          </div>
        }
      >
        <div class="grid gap-3 @lg:grid-cols-2">
          <Field label={t('auth.name')} icon="person-outline-rounded" value={name} onInput={setName} maxLength={80} autoComplete="off" inputRef={first} required {...field('name')} />
          <Field label={t('auth.email')} icon="mail-outline-rounded" type="email" inputMode="email" value={email} onInput={setEmail} maxLength={254} autoComplete="off" required {...field('email')} />
        </div>
        <RolePick name="invite-role" role={role} extra={extra} only={only} icons={icons} i18n={i18n} onChange={(r, e) => (setRole(r), setExtra(e))} />
        <WorksIn role={role} place={place} places={places} i18n={i18n} onChange={setPlace} />
        <Button type="submit" variant="inverse" busy={busy} class="w-full rounded-full tracking-[0.12em] uppercase sm:w-auto sm:self-start">
          {t('team.invite.send')}
        </Button>
      </Beside>
    </form>
  );
}

/** Where someone stands: here lately, or still to come in. */
function Standing({ person, i18n: { t, ago, date } }: { person: Person; i18n: I18n }) {
  const ends = inviteEnds(person);
  if (person.status === 'active') return person.seen ? <span>{t('team.seen', { when: ago(person.seen) })}</span> : null;
  if (ends && ends < new Date()) return <span class="font-medium text-error">{t('team.expired')}</span>;
  return <span>{t(ends ? 'team.invited' : 'team.invitedKnown', { when: ago(person.since), date: ends ? date(ends.toISOString()) : '' })}</span>;
}

function PersonCard({ person, places, mine, editable, first, open, onOpen, busy, icons, i18n, act, index }: { person: Person; places: Place[]; mine: boolean; editable: boolean; first: boolean; open: boolean; onOpen: () => void; busy: boolean; icons: StatusIcons; i18n: I18n; act: Act; index: number }) {
  const { t, l, locale } = i18n;
  const [role, setRole] = useState(person.role);
  const [extra, setExtra] = useState(person.extra ?? []);
  const [place, setPlace] = useState(person.place ?? '');
  useEffect(() => {
    if (open) return;
    setRole(person.role);
    setExtra(person.extra ?? []);
    setPlace(person.place ?? '');
  }, [open, person]);
  const same = role === person.role && [...extra].sort().join() === [...(person.extra ?? [])].sort().join() && (!roleById(role)?.onePlace || place === (person.place ?? ''));
  const invited = person.status === 'invited';
  const face = (
    <>
      <span class="relative grid size-14 shrink-0 place-items-center">
        {!invited && <span aria-hidden="true" class="lux-portrait-ring absolute inset-0 rounded-full" />}
        {!invited && <span aria-hidden="true" class="absolute inset-0.5 rounded-full bg-surface" />}
        <Monogram name={person.name} quiet={invited} class={`relative text-title-l ${invited ? 'size-13' : 'size-11'}`} />
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span class="text-title-m font-medium break-words">{person.name}</span>
          <span class="inline-flex h-6 items-center gap-1 rounded-full bg-secondary-container px-2.5 text-label-m font-medium text-on-secondary-container">
            <SvgIcon body={icons[roleById(person.role)?.icon ?? '']} class="size-4" />
            {l(roleLabel(person.role))}
          </span>
          {places.length > 1 && person.place && roleById(person.role)?.onePlace && (
            <span class={`inline-flex h-6 max-w-full items-center gap-1 rounded-full border px-2.5 text-label-m font-medium ${places.some((p) => p.id === person.place) ? 'border-outline-variant' : 'border-error text-error'}`}>
              <SvgIcon name="warehouse-outline-rounded" class="size-4 shrink-0" />
              <span class="truncate">{nameOf(places, person.place, t)}</span>
            </span>
          )}
          {person.extra?.map((id) => (
            <span key={id} class="inline-flex h-6 items-center rounded-full border border-outline-variant px-2.5 text-label-m font-medium">
              {l(permissions.find((p) => p.id === id)?.label)}
            </span>
          ))}
        </span>
        <span class="flex flex-col text-body-m text-on-surface-variant sm:flex-row sm:flex-wrap sm:gap-x-5">
          <span class="truncate">{person.email}</span>
          {mine ? <span>{t('team.you')}</span> : <Standing person={person} i18n={i18n} />}
        </span>
        <span class="mt-1.5 flex sm:hidden">
          <DoorsInShort role={person.role} extra={person.extra} i18n={i18n} />
        </span>
      </span>
      <span class="hidden self-center sm:flex">
        <DoorsInShort role={person.role} extra={person.extra} i18n={i18n} />
      </span>
    </>
  );
  return (
    <li class={`animate-rise-in rounded-[1.5rem] border transition-[border-color,background-color] duration-(--duration-effects) ${open ? 'border-on-surface bg-surface' : 'border-outline-variant/60'}`} style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
      {editable ? (
        <button type="button" data-ripple aria-expanded={open} onClick={() => (onOpen(), haptic(6))} class="state-layer flex w-full items-start gap-3.5 rounded-[1.5rem] p-4 text-left sm:p-5">
          {face}
          <SvgIcon name="expand-more-rounded" class={`size-6 shrink-0 self-center text-on-surface-variant transition-[rotate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open ? 'rotate-180' : ''}`} />
        </button>
      ) : (
        <div class="flex items-start gap-3.5 p-4 sm:p-5">{face}</div>
      )}
      {editable && (
        <Reveal open={open}>
          <div class="@container flex flex-col gap-4 px-4 pb-4 sm:px-5 sm:pb-5">
            {!first && (
              <Beside stage={<Doors role={role} extra={extra} icons={icons} i18n={i18n} />}>
                <RolePick name={`role-${person.person}`} role={role} extra={extra} icons={icons} i18n={i18n} onChange={(r, e) => (setRole(r), setExtra(e))} />
                <WorksIn role={role} place={place} places={places} i18n={i18n} onChange={setPlace} />
                <Reveal open={!same} class={same ? '-mb-4' : ''}>
                  <Button type="button" variant="inverse" busy={busy} onClick={() => void act({ do: 'change', person: person.person, role, extra, ...(place && roleById(role)?.onePlace ? { place } : {}) }, person.name)} class="w-full rounded-full tracking-[0.12em] uppercase sm:w-auto">
                    {t('common.save')}
                  </Button>
                </Reveal>
              </Beside>
            )}
            <div class="flex flex-col gap-1">
              {invited && !person.known && (
                <button type="button" data-ripple disabled={busy} onClick={() => void act({ do: 'resend', person: person.person, locale }, person.name)} class="state-layer press-morph -ml-3 inline-flex h-10 w-fit items-center rounded-full px-3 text-label-l font-medium underline underline-offset-4 disabled:opacity-60">
                  {t('team.resend')}
                </button>
              )}
              <AskFirst
                label={t(invited ? 'team.withdraw' : 'team.remove')}
                question={t(invited ? 'team.withdrawSure' : 'team.removeSure', { name: person.name })}
                keep={t('common.cancel')}
                yes={t(invited ? 'team.withdraw' : 'team.remove')}
                busy={busy}
                onYes={() => void act({ do: 'remove', person: person.person }, person.name)}
              />
            </div>
          </div>
        </Reveal>
      )}
    </li>
  );
}

/** Nobody else yet: who usually joins, each a tap away from being invited. */
function Alone({ icons, i18n, onInvite }: { icons: StatusIcons; i18n: I18n; onInvite: (role: string) => void }) {
  const { t, l } = i18n;
  return (
    <section class="@container flex animate-rise-in flex-col gap-4 rounded-[1.75rem] border border-dashed border-outline-variant p-4 sm:p-6">
      <div class="flex flex-col gap-1">
        <h2 class="font-display text-headline-s">{t('team.alone.title')}</h2>
        <p class="max-w-prose text-body-m text-on-surface-variant">{t('team.alone.text')}</p>
      </div>
      <ul class="grid gap-2 @xl:grid-cols-2">
        {[...roles.slice(1), roles[0]!].map((r) => (
          <li key={r.id}>
            <button type="button" data-ripple onClick={() => onInvite(r.id)} class="state-layer flex h-full w-full items-center gap-3.5 rounded-2xl border border-outline-variant/60 p-3.5 text-left transition-[border-color] duration-(--duration-effects) hover:border-outline">
              <IconCircle body={icons[r.icon]} tone="sand" />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="text-title-m font-medium">{l(r.label)}</span>
                <span class="text-body-m text-on-surface-variant">{l(r.text)}</span>
                <span class="mt-1.5 flex @md:hidden">
                  <DoorsInShort role={r.id} i18n={i18n} />
                </span>
              </span>
              <span class="hidden @md:flex">
                <DoorsInShort role={r.id} i18n={i18n} />
              </span>
              <SvgIcon name="add-rounded" class="size-5 shrink-0 text-on-surface-variant" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Support({ until, busy, i18n: { t, date }, act }: { until?: string; busy: boolean; i18n: I18n; act: Act }) {
  const [days, setDays] = useState(supportDays[0]!);
  return (
    <section class={CARD}>
      <h2 class={LABEL}>{t('team.support')}</h2>
      <div class="flex items-start gap-3">
        <Door open={!!until} class="h-18 w-12 shrink-0" />
        <p class="flex min-w-0 flex-col">
          <span class="text-body-l font-medium">{until ? t('team.support.on', { date: date(until, true) }) : t('team.support.off')}</span>
          <span class="text-body-m text-on-surface-variant">{t(until ? 'team.support.onText' : 'team.support.text')}</span>
        </p>
      </div>
      {until ? (
        <Button type="button" variant="tonal" busy={busy} class="self-start rounded-full" onClick={() => void act({ do: 'support', days: null })}>
          {t('team.support.stop')}
        </Button>
      ) : (
        <div class="-my-2">
        <AskFirst label={t('team.support.open')} question={t('team.support.long')} keep={t('common.cancel')} yes={t('team.support.allow')} busy={busy} onYes={() => void act({ do: 'support', days })}>
          <div role="radiogroup" aria-label={t('team.support.long')} class="flex flex-wrap gap-2">
            {supportDays.map((n) => (
              <Chip key={n} name="support" value={String(n)} label={t('team.days', { count: n })} checked={days === n} onPick={() => setDays(n)} />
            ))}
          </div>
        </AskFirst>
        </div>
      )}
    </section>
  );
}

const SHOWN = 4;
function Changes({ log, i18n: { t, l, ago } }: { log: TeamChange[]; i18n: I18n }) {
  const [all, setAll] = useState(false);
  const said = ({ what, by, platform, about = '', role, was, days }: TeamChange) =>
    t(what === 'change' && role === was ? 'team.log.extra' : what === 'support' ? 'team.log.support' : `team.log.${what}`, {
      by: platform ? l(platformRole.label) : (by ?? ''),
      about,
      role: l(roleLabel(role)),
      was: l(roleLabel(was)),
      ...(days ? { count: days } : {}),
    });
  return (
    <section class={CARD}>
      <h2 class={LABEL}>{t('team.log')}</h2>
      {log.length ? (
        <ol class="flex flex-col gap-3.5">
          {log.slice(0, all ? log.length : SHOWN).map((e, i) => (
            <li key={e.id} class="lux-thread" style={{ '--d': i }}>
              {e.platform ? (
                <span class="relative grid size-9 animate-pop-in place-items-center rounded-full border border-brand/60 bg-surface text-brand">
                  <SvgIcon name="storefront-outline-rounded" class="size-5" />
                </span>
              ) : (
                <Monogram name={e.by ?? e.about ?? ''} class={`relative size-9 animate-pop-in text-title-m ${i ? '' : 'ring-2 ring-brand ring-offset-2 ring-offset-surface'}`} />
              )}
              <span class="flex min-w-0 flex-col text-body-m">
                <span>{said(e)}</span>
                <span class="text-label-m text-on-surface-variant">{ago(e.at)}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p class="text-body-m text-on-surface-variant">{t('team.log.none')}</p>
      )}
      {log.length > SHOWN && !all && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => setAll(true)}>
          {t('admin.more')}
        </Button>
      )}
    </section>
  );
}

function TeamPage({ visit: { api, me, here }, icons, photos, i18n, onLost }: { visit: Inside; icons: StatusIcons; photos: string[]; i18n: I18n; onLost: () => void }) {
  const { t } = i18n;
  const [team, setTeam] = useState<Team>();
  const [places, setPlaces] = useState<Place[]>([]);
  const [open, setOpen] = useState('');
  const [inviting, setInviting] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const top = useRef<HTMLDivElement>(null);
  const owner = here.can.includes('team.manage');

  const failed = (e: unknown) => {
    const key = e instanceof AccountError ? e.key : 'auth.error.generic';
    if (['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(key)) onLost();
    setError(t(key));
    return key;
  };
  const load = () => {
    setError('');
    return api.team(shop.id).then(setTeam, failed);
  };
  useEffect(() => {
    void load();
    // Who works where only matters in a shop with several places.
    if (owner && hasFeature('warehouses')) api.places().then((p) => setPlaces(p.list), () => undefined);
  }, []);

  const act: Act = async (action, about = '') => {
    setBusy(true);
    setError('');
    setDone('');
    try {
      const now = await api.change(shop.id, action);
      setTeam(now);
      if (action.do !== 'support') setOpen('');
      const said = action.do === 'invite' && now.known ? 'inviteKnown' : action.do === 'support' && !action.days ? 'supportEnd' : action.do;
      setDone(t(`team.done.${said}`, { name: about }));
      haptic([10, 40, 10]);
      return true;
    } catch (e) {
      // Someone else was quicker: show how it is now, with why.
      if (failed(e) === 'team.error.changed') await api.team(shop.id).then(setTeam, () => undefined);
      haptic([30, 40, 30]);
      return false;
    } finally {
      setBusy(false);
      if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: 'start' });
    }
  };
  const invite = (role: string) => {
    setDone('');
    setOpen('');
    setInviting(role);
    top.current?.scrollIntoView({ block: 'start' });
  };

  const people = team?.people ?? [];
  // Support can name an owner, and put a mistake right, until one has come in.
  const waits = !people.some((p) => p.role === 'owner' && p.status === 'active');
  // With nobody to name an owner but them, the form is the page.
  const naming = !!team && !owner && waits && !people.length;
  const alone = owner && people.length === 1;
  return (
    <div ref={top} class="flex scroll-mt-20 flex-col gap-4 pt-4">
      <ConsoleHead page="team" can={here.can} photos={photos} i18n={i18n}>
        {team && owner && !inviting && !alone && (
          <Button type="button" variant="inverse" class="w-full rounded-full sm:w-auto sm:justify-self-end" onClick={() => invite('orders')}>
            <SvgIcon name="add-rounded" class="size-5" />
            {t('team.invite')}
          </Button>
        )}
      </ConsoleHead>
      {error && <Notice tone="error">{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}
      {!team && error && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => void load()}>
          {t('courier.retry')}
        </Button>
      )}
      {!team && !error && <Spinner label={t('common.loading')} />}
      {team && (
        <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
          <div class="flex min-w-0 flex-col gap-3">
            {!owner && <Notice>{t(waits ? 'team.first.wait' : 'team.first.done')}</Notice>}
            {naming && <InviteForm start="owner" only="owner" places={[]} busy={busy} icons={icons} i18n={i18n} act={act} />}
            {inviting && <InviteForm key={inviting} start={inviting} places={places} busy={busy} icons={icons} i18n={i18n} act={act} onClose={() => setInviting(undefined)} />}
            {people.length > 0 && (
              <ul class="flex flex-col gap-3" aria-label={t('team.title')}>
                {people.map((p, i) => (
                  <PersonCard
                    key={p.person}
                    person={p}
                    places={places}
                    mine={p.person === me.id}
                    editable={owner ? p.person !== me.id : waits && p.status === 'invited'}
                    first={!owner}
                    open={open === p.person}
                    onOpen={() => setOpen(open === p.person ? '' : p.person)}
                    busy={busy}
                    icons={icons}
                    i18n={i18n}
                    act={act}
                    index={i}
                  />
                ))}
              </ul>
            )}
            {alone && !inviting && <Alone icons={icons} i18n={i18n} onInvite={invite} />}
          </div>
          <div class="flex min-w-0 flex-col gap-3 lg:sticky lg:top-20">
            {owner && !alone && onlyOwner(people) && (
              <section class="flex animate-rise-in flex-col gap-3 rounded-[1.5rem] bg-surface-container p-4 sm:p-5">
                <p class="flex items-start gap-3 text-body-m">
                  <SvgIcon body={icons[roleById('owner')!.icon]} class="size-5 shrink-0" />
                  <span>
                    <b class="font-medium">{t('team.only.title')}</b> {t('team.only.text')}
                  </span>
                </p>
                <button type="button" data-ripple onClick={() => invite('owner')} class="state-layer press-morph inline-flex min-h-11 items-center self-start rounded-full bg-inverse-surface px-5 py-2.5 text-left text-label-l font-medium text-inverse-on-surface">
                  {t('team.only.do')}
                </button>
              </section>
            )}
            {owner && <Support until={team.support} busy={busy} i18n={i18n} act={act} />}
            <Changes log={team.log} i18n={i18n} />
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminTeam({ locale, icons, photos }: { locale: string; icons: StatusIcons; photos: string[] }): ComponentChildren {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('team', i18n);
  return door.state === 'in' ? <TeamPage visit={door.visit} icons={icons} photos={photos} i18n={i18n} onLost={() => knock(true)} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
