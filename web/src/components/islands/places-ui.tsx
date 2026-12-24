// Where the shop keeps its stock, on the Stock page: a drawn building for each
// place with its boxes in the doorway, the row to look into one of them, the
// form that adds, closes and orders them, and what is on its way between two.
// The rules are in src/lib/places.ts; the looks in global.css ("The places").
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { MAIN, nameOf, placeKinds, placeName, placesMost, wrongPlaces, type Place, type PlaceDraft, type PlaceKind, type Places } from '@/lib/places';
import { BOXES, boxesFor, piecesIn, type Transfer } from '@/lib/stockroom';
import { Field, Reveal, Switch, haptic } from './fields';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, Notice, QuantityStepper, Segments } from './ui';

export const ALL = 'all';

/** A shop under its awning, or a warehouse under its roof, with up to six boxes inside. */
export function Building({ kind, boxes = 0, class: className = 'h-12 w-16' }: { kind: PlaceKind; boxes?: number; class?: string }) {
  return (
    <svg viewBox="0 0 72 54" class={`lux-building shrink-0 ${className}`} aria-hidden="true">
      <path d="M2 52.5h68" class="ground" />
      {kind === 'shop' ? <path d="M9 18h54v34.5H9z" class="wall" /> : <path d="M6 21 36 4l30 17v31.5H6z" class="wall" />}
      <path d={kind === 'shop' ? 'M17 27h38v25.5H17z' : 'M16 27h40v25.5H16z'} class="inside" />
      {Array.from({ length: Math.min(boxes, BOXES) }, (_, i) => (
        <rect key={i} class="box" style={{ '--i': i }} x={19.5 + (i % 3) * 11.4} y={42 - Math.floor(i / 3) * 10} width="10" height="9" rx="1.2" />
      ))}
      {kind === 'shop' ? (
        <>
          <path d="M6 10h60l3 11H3z" class="awning" />
          <path d="M3 21a5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0 5.5 5.5 0 0 0 11 0z" class="awning" />
        </>
      ) : (
        <>
          <path d="M3.5 22.5 36 4l32.5 18.5" class="roof" />
          <path d="M16 24.5h40" class="roof" />
        </>
      )}
    </svg>
  );
}

const CARD = 'state-layer press-morph flex min-w-[12.5rem] flex-1 items-center gap-3 rounded-[1.25rem] border border-outline-variant/60 p-2.5 pr-4 text-left transition-colors duration-(--duration-effects) aria-pressed:border-on-surface aria-pressed:bg-surface-container-low sm:max-w-80';

/** Keeps the picked one in sight in a row that scrolls. */
function useInSight(picked: string) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const here = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (here) row.current!.scrollLeft += here.getBoundingClientRect().left - row.current!.getBoundingClientRect().left - (row.current!.clientWidth - here.offsetWidth) / 2;
  }, [picked]);
  return row;
}

export interface Standing {
  /** What it has that is not sold. */
  left: number;
  /** On its way there. */
  coming: number;
}
/** Every place with what it has, to look into one at a time; the whole shop comes first. */
export function PlaceRail({ places, at, total, stands, onGo, onManage, i18n }: { places: Place[]; at: string; total: number; stands: Record<string, Standing>; onGo: (id: string) => void; onManage?: () => void; i18n: I18n }) {
  const { t } = i18n;
  const fullest = Math.max(1, ...Object.values(stands).map((s) => s.left));
  const go = (id: string) => () => (onGo(id), haptic(6));
  const row = useInSight(at);
  return (
    <div class="flex min-w-0 items-stretch gap-2.5">
      <div ref={row} class="scroll-row -ml-1 flex min-w-0 flex-1 items-stretch gap-2.5 overflow-x-auto px-1 py-0.5" role="group" aria-label={t('places.title')}>
        <button type="button" data-ripple aria-pressed={at === ALL} onClick={go(ALL)} class={`${CARD} min-w-max!`}>
          <span class="grid h-12 w-11 shrink-0 place-items-center rounded-t-full rounded-b-lg bg-surface-container text-brand ring-1 ring-brand/40">
            <SvgIcon name="inventory-2-outline-rounded" class="size-5" />
          </span>
          <span class="flex min-w-0 flex-col">
            <span class="truncate text-title-s font-medium">{t('places.all')}</span>
            <span class="text-label-m whitespace-nowrap text-on-surface-variant tabular-nums">{t('stock.left', { count: total })}</span>
          </span>
        </button>
        {places.map((p) => {
          const { left, coming } = stands[p.id] ?? { left: 0, coming: 0 };
          return (
            <button key={p.id} type="button" data-ripple aria-pressed={at === p.id} onClick={go(p.id)} class={CARD} data-tooltip={t(p.sends ? 'places.sends.text' : 'places.refills.text')}>
              <Building kind={p.kind} boxes={boxesFor(left, fullest)} />
              <span class="flex min-w-0 flex-col">
                <span class="truncate text-title-s font-medium">{nameOf(places, p.id, t)}</span>
                <span class="text-label-m whitespace-nowrap text-on-surface-variant tabular-nums">{t(p.sends ? 'stock.left' : 'stock.kept', { count: left })}</span>
                {coming > 0 && (
                  <span class="flex items-center gap-1 text-label-m font-medium whitespace-nowrap text-brand tabular-nums">
                    <SvgIcon name="trolley-outline-rounded" class="size-4" />
                    {t('stock.coming', { count: coming })}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {onManage && (
        <button type="button" data-ripple onClick={onManage} aria-label={t('places.manage')} data-tooltip={t('places.manage')} class="state-layer press-morph my-0.5 grid w-12 shrink-0 place-items-center rounded-[1.25rem] border border-dashed border-outline text-on-surface-variant">
          <SvgIcon name="edit-outline-rounded" class="size-5" />
        </button>
      )}
    </div>
  );
}

/** Adding, naming, ordering and closing the places. All of it is saved at once. */
export function PlacesEditor({ places, i18n, onSave, onClose }: { places: Places; i18n: I18n; onSave: (list: PlaceDraft[], rev?: string) => Promise<void>; onClose: () => void }) {
  const { t, date } = i18n;
  type Row = PlaceDraft & { key: string };
  const rowsOf = (list: Place[]): Row[] => list.map((p) => ({ ...p, key: p.id }));
  const [rows, setRows] = useState<Row[]>(() => rowsOf(places.list));
  const [left, setLeft] = useState<Record<string, boolean>>({});
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const fresh = useRef(0);
  const last = useRef<string | undefined>(undefined);
  const head = useRef<HTMLDivElement>(null);
  const plain = ({ id, name, kind, sends }: PlaceDraft): PlaceDraft => ({ ...(id ? { id } : {}), name: name.trim().replace(/\s+/g, ' '), kind, sends });
  const same = JSON.stringify(rows.map(plain)) === JSON.stringify(places.list.map(plain));
  const wrong = wrongPlaces(rows);
  // Saved by someone else, or by us: start from what there is now.
  useEffect(() => setRows(rowsOf(places.list)), [places.rev]);
  useEffect(() => {
    if (same) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [same]);
  const set = (key: string, to: Partial<PlaceDraft>) => (setDone(false), setError(''), setRows((all) => all.map((r) => (r.key === key ? { ...r, ...to } : r))));
  const add = () => {
    const key = `new${++fresh.current}`;
    last.current = key;
    setDone(false);
    setRows((all) => [...all, { key, name: '', kind: 'warehouse', sends: true }]);
    haptic(6);
  };
  const up = (i: number) => {
    setDone(false);
    setRows((all) => all.map((r, j) => (j === i - 1 ? all[i]! : j === i ? all[i - 1]! : r)));
    haptic(6);
  };
  const save = async (e: Event) => {
    e.preventDefault();
    if (Object.keys(wrong.names).length || !wrong.sends) {
      setLeft(Object.fromEntries(rows.map((r) => [r.key, true])));
      setShake((n) => n + 1);
      return haptic([30, 40, 30]);
    }
    setBusy(true);
    setError('');
    try {
      await onSave(rows.map(plain), places.rev);
      setDone(true);
      setLeft({});
      haptic([10, 40, 10]);
    } catch (x) {
      setError(t(x instanceof AccountError ? x.key : 'auth.error.generic'));
      haptic([30, 40, 30]);
    }
    setBusy(false);
    head.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  return (
    <form noValidate onSubmit={save} class="mx-auto flex w-full max-w-4xl animate-fade-in flex-col gap-4">
      <button type="button" data-ripple onClick={onClose} class="state-layer press-morph -ml-2 inline-flex h-11 w-fit items-center gap-1.5 rounded-full pr-4 pl-2 text-label-l font-medium whitespace-nowrap">
        <SvgIcon name="arrow-back-rounded" class="size-5" />
        {t('stock.title')}
      </button>
      <div ref={head} class="lux-banner relative isolate flex scroll-mt-24 flex-col gap-4 overflow-clip rounded-[1.5rem] p-4 sm:flex-row sm:items-end sm:justify-between sm:gap-8 sm:p-6">
        <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
        <div class="flex min-w-0 flex-col gap-1.5">
          <h2 class="font-display text-headline-s leading-tight sm:text-headline-m">{t('places.heading')}</h2>
          <p class="max-w-prose text-body-m text-on-surface-variant">{t('places.text')}</p>
          {places.changed && <p class="text-label-m text-on-surface-variant">{t('places.changed', { name: places.changed.by, date: date(places.changed.at, true) })}</p>}
        </div>
        <span aria-hidden="true" class="flex min-w-0 items-end gap-1 sm:shrink-0">
          {rows.slice(0, 4).map((r) => (
            <span key={r.key} class="flex min-w-0 animate-pop-in flex-col items-center gap-1">
              <SvgIcon name={r.sends ? 'local-shipping-outline-rounded' : 'trolley-outline-rounded'} class="size-4 text-brand" />
              <Building kind={r.kind} boxes={r.sends ? 6 : 3} class="h-auto w-19 max-w-full" />
            </span>
          ))}
        </span>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {done && (
        <p role="status" class="flex min-h-14 animate-rise-in items-center gap-2 rounded-[1.25rem] bg-secondary-container px-4 text-body-m font-medium text-on-secondary-container">
          <SvgIcon name="check-circle-rounded" class="size-5 shrink-0" />
          {t('places.saved')}
        </p>
      )}
      <ol class="flex flex-col gap-3">
        {rows.map((r, i) => {
          const problem = wrong.names[i];
          return (
            <li key={r.key} class="@container flex animate-rise-in flex-col gap-4 rounded-[1.5rem] border border-outline-variant/60 p-4 sm:p-5">
              <div class="flex items-center justify-between gap-3">
                <span class="flex min-w-0 items-center gap-3">
                  <Building kind={r.kind} boxes={3} />
                  <span class="flex min-w-0 flex-col">
                    <span class="truncate text-title-m font-medium">{r.name.trim() || t(r.id === MAIN ? 'places.main' : 'places.new')}</span>
                    <span class="text-label-m text-on-surface-variant">{t(r.sends ? (rows.findIndex((x) => x.sends) === i ? 'places.first' : 'places.sends') : 'places.refills')}</span>
                  </span>
                </span>
                {i > 0 && (
                  <button type="button" data-ripple onClick={() => up(i)} aria-label={t('places.earlier', { name: r.name.trim() || t(r.id === MAIN ? 'places.main' : 'places.new') })} data-tooltip={t('places.earlierTip')} class="state-layer press-morph grid size-11 shrink-0 place-items-center rounded-full border border-outline-variant">
                    <SvgIcon name="arrow-upward-rounded" class="size-5" />
                  </button>
                )}
              </div>
              <div class="grid items-start gap-4 @xl:grid-cols-[minmax(0,1fr)_auto]">
                <Field
                  label={t('places.name')}
                  value={r.name}
                  onInput={(name) => set(r.key, { name })}
                  onBlur={() => setLeft((now) => ({ ...now, [r.key]: true }))}
                  maxLength={placeName}
                  autoComplete="off"
                  hint={r.id === MAIN ? t('places.mainHint') : undefined}
                  error={left[r.key] && problem ? t(`places.name.${problem}`) : undefined}
                  shake={problem ? shake : 0}
                  inputRef={r.key === last.current ? (el: HTMLInputElement | null) => void (el && last.current === r.key && ((last.current = undefined), el.focus())) : undefined}
                  required={r.id !== MAIN}
                />
                <span class="@xl:pt-1.5">
                  <Segments value={r.kind} label={t('places.kind')} options={placeKinds.map((id) => ({ id, label: t(`places.kind.${id}`) }))} onChange={(kind) => set(r.key, { kind })} />
                </span>
              </div>
              <div class="flex items-center justify-between gap-4">
                <span class="flex flex-col">
                  <span class="text-body-l font-medium">{t('places.sends')}</span>
                  <span class="text-body-m text-on-surface-variant">{t(r.sends ? 'places.sends.text' : 'places.refills.text')}</span>
                </span>
                <Switch checked={r.sends} label={t('places.sends')} onChange={(sends) => set(r.key, { sends })} />
              </div>
              {r.id !== MAIN && (
                <AskFirst label={t(r.id ? 'places.close' : 'places.drop')} question={t(r.id ? 'places.close.sure' : 'places.drop.sure')} keep={t('common.cancel')} yes={t(r.id ? 'places.close' : 'places.drop')} onYes={() => (setDone(false), setRows((all) => all.filter((x) => x.key !== r.key)))} />
              )}
            </li>
          );
        })}
      </ol>
      {!wrong.sends && <Notice tone="error">{t('places.noneSends')}</Notice>}
      {rows.length < placesMost && (
        <button type="button" data-ripple onClick={add} class="state-layer press-morph flex min-h-16 items-center justify-center gap-2 rounded-[1.5rem] border border-dashed border-outline px-4 text-label-l font-medium">
          <SvgIcon name="add-rounded" class="size-5" />
          {t('places.add')}
        </button>
      )}
      {!same && (
        <div class="sticky bottom-3 z-30 flex animate-rise-in items-center justify-between gap-2 rounded-full bg-inverse-surface p-1.5 text-inverse-on-surface shadow-lg max-sm:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] sm:ml-auto sm:w-fit sm:gap-6">
          <button type="button" data-ripple onClick={() => (setRows(rowsOf(places.list)), setLeft({}), setError(''))} class="state-layer press-morph h-11 rounded-full px-4 text-label-l font-medium">
            {t('stock.undo')}
          </button>
          <button type="submit" data-ripple disabled={busy} class="state-layer press-morph inline-flex h-11 min-w-0 items-center rounded-full bg-inverse-primary px-5 text-label-l font-medium text-on-primary-container disabled:opacity-60">
            {t('places.save')}
          </button>
        </div>
      )}
    </form>
  );
}

/** Pieces between two places: whoever unpacks them says that they came, or how many did. */
export function TransferCard({ move, places, mine, busy, labelOf, i18n, act }: { move: Transfer; places: Place[]; /** The one place this person works in. */ mine?: string; busy: boolean; labelOf: (variant: string) => string; i18n: I18n; act: (action: { do: 'here'; move: string; pieces?: Record<string, number> } | { do: 'undo'; move: string }) => void }) {
  const { t, ago } = i18n;
  const [some, setSome] = useState(false);
  const [came, setCame] = useState<Record<string, number>>(move.pieces);
  const count = piecesIn(move.pieces);
  const to = nameOf(places, move.to, t);
  const from = nameOf(places, move.from, t);
  const missing = count - piecesIn(came);
  return (
    <li class="@container flex animate-rise-in flex-col gap-3 rounded-[1.5rem] bg-surface-container-low p-4">
      <div class="flex flex-col gap-3 @lg:flex-row @lg:items-center @lg:gap-5">
        <Route from={places.find((p) => p.id === move.from)?.kind ?? 'warehouse'} to={places.find((p) => p.id === move.to)?.kind ?? 'warehouse'} />
        <div class="flex min-w-0 flex-1 flex-col">
          <h4 class="text-title-m font-medium text-balance">{t('stock.move.title', { count, from, to })}</h4>
          <span class="text-body-m text-on-surface-variant">{`${t('admin.by', { name: move.by })} · ${ago(move.at)}`}</span>
        </div>
      </div>
      <ul class="flex flex-wrap gap-1.5">
        {Object.entries(move.pieces).map(([v, n]) => (
          <li key={v} class="inline-flex h-7 items-center gap-1.5 rounded-full bg-surface px-3 text-label-m whitespace-nowrap tabular-nums">
            <span class="font-medium first-letter:uppercase">{labelOf(v)}</span>
            <span class="text-on-surface-variant">{n}</span>
          </li>
        ))}
      </ul>
      {(!mine || mine === move.to) && (
        <>
          <Reveal open={some} class={some ? '' : '-mb-3'}>
            <ul class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-2.5 pt-1" aria-label={t('stock.move.howMany')}>
              {Object.entries(move.pieces).map(([v, n]) => (
                <li key={v} class="flex flex-col gap-1.5">
                  <span class="px-1 text-label-l font-medium first-letter:uppercase">{labelOf(v)}</span>
                  <QuantityStepper value={came[v]} min={0} max={n} onChange={(x) => setCame((now) => ({ ...now, [v]: x }))} label={t('stock.move.cameOf', { size: labelOf(v) })} less={t('stock.less')} more={t('stock.more')} />
                </li>
              ))}
            </ul>
          </Reveal>
          <div class="flex flex-wrap items-center gap-2">
            <Button type="button" variant="inverse" busy={busy} class="rounded-full" onClick={() => act({ do: 'here', move: move.id, ...(some && missing ? { pieces: came } : {}) })}>
              {some && missing ? t('stock.move.cameSome', { count: count - missing }) : t('stock.move.came')}
            </Button>
            <Button type="button" variant="text" onClick={() => (setSome(!some), setCame(move.pieces))}>
              {t(some ? 'stock.move.allCame' : 'stock.move.missing')}
            </Button>
          </div>
        </>
      )}
      {(!mine || mine === move.from) && <AskFirst label={t('stock.move.undo')} question={t('stock.move.undoSure', { from })} keep={t('stock.move.undoNo')} yes={t('stock.move.undoYes')} busy={busy} onYes={() => act({ do: 'undo', move: move.id })} />}
    </li>
  );
}

/** Two buildings with a trolley going from one to the other. */
export function Route({ from, to, class: className = '' }: { from: PlaceKind; to: PlaceKind; class?: string }) {
  return (
    <span aria-hidden="true" class={`flex w-fit shrink-0 items-end gap-1 ${className}`}>
      <Building kind={from} boxes={3} class="h-10 w-13" />
      <span class="lux-way">
        <SvgIcon name="trolley-outline-rounded" class="size-5" />
      </span>
      <Building kind={to} boxes={1} class="h-10 w-13" />
    </span>
  );
}

/** Each place with what it has of one product: which one the numbers below are for. */
export function PlacePick({ places, at, mine, leftIn, onPick, i18n: { t } }: { places: Place[]; at: string; mine?: string; leftIn: (id: string) => number | undefined; onPick: (id: string) => void; i18n: I18n }) {
  const row = useInSight(at);
  return (
    <div class="flex flex-col gap-2">
      <span class={`${LABEL} px-1 text-on-surface-variant`}>{t('places.where')}</span>
      <div ref={row} class="scroll-row -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5" role="group" aria-label={t('places.where')}>
        {places.map((p) => {
          const left = leftIn(p.id);
          return (
            <button key={p.id} type="button" data-ripple aria-pressed={p.id === at} disabled={!!mine && mine !== p.id} onClick={() => (onPick(p.id), haptic(6))} class="state-layer press-morph flex shrink-0 items-center gap-2.5 rounded-2xl border border-outline-variant py-1.5 pr-4 pl-2 text-left transition-colors duration-(--duration-effects) disabled:border-dashed aria-pressed:border-on-surface aria-pressed:bg-surface-container-low">
              <Building kind={p.kind} boxes={left ? Math.min(BOXES, left) : 0} class="h-9 w-12" />
              <span class="flex flex-col">
                <span class="max-w-40 truncate text-label-l font-medium">{nameOf(places, p.id, t)}</span>
                <span class="text-label-m text-on-surface-variant tabular-nums">{left === undefined ? t('stock.level.open') : t(p.sends ? 'stock.left' : 'stock.kept', { count: left })}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
