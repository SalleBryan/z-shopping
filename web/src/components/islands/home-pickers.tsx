// Picking for the home page: products of the shop, one or several in order,
// and a photo, among those of the shop's products or one from this device.
// Both open in a sheet over the page being arranged.
import { useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { HomePhoto } from '@/lib/home';
import type { I18n } from '@/lib/i18n';
import { limits, photoKey, type Department } from '@/lib/piece-draft';
import { readyPhoto } from '@/lib/photo-file';
import type { ProductFacts } from '@/lib/products';
import { rank } from '@/lib/search';
import { haptic, LoadingIndicator, SearchBar } from './fields';
import { Departments, EmptyShelf, EVERYWHERE } from './product-list';
import { Sheet } from './sheet';
import { SvgIcon } from './SvgIcon';
import { Button, Notice } from './ui';

/** A product as the shop has it now. */
export type Item = ProductFacts & { hidden?: boolean };
/** A photo to pick from, and the product it belongs to. */
export interface Shot {
  image: HomePhoto;
  of?: string;
}

const GRID = 'grid grid-cols-2 gap-3 sm:grid-cols-3';
const SCROLL = 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pt-1 pb-6 md:px-6';
const Title = ({ id, children }: { id: string; children: string }) => (
  <h2 id={id} class="font-display text-headline-s leading-tight">
    {children}
  </h2>
);

/** The departments one can look through, and the one being looked through. */
function useDepartment(departments: Department[], used: string[]) {
  const [at, setAt] = useState(EVERYWHERE);
  return { list: departments.filter((d) => used.includes(d.id)), at, setAt };
}

/** Products to pick: one, which closes the sheet, or several in the order they are tapped. */
export function PieceSheet({ title, items, departments, picked, taken = [], least = 1, most = 1, i18n, onPick, onClose }: {
  title: string;
  items: Item[];
  departments: Department[];
  picked: string[];
  /** Shown next to it already, so not to be picked again. */
  taken?: string[];
  least?: number;
  most?: number;
  i18n: I18n;
  onPick: (ids: string[]) => void;
  onClose: () => void;
}) {
  const { t, href, locale } = i18n;
  const [words, setWords] = useState('');
  const [chosen, setChosen] = useState(picked);
  const several = most > 1;
  // One that is off sale would not be shown; among several, one that is there already can still be taken out.
  const all = items.filter((x) => (!x.hidden || (several && picked.includes(x.id))) && !taken.includes(x.id));
  const { list, at, setAt } = useDepartment(departments, all.map((x) => x.category));
  const query = words.trim();
  const shown = useMemo(() => (query ? rank(all, query, locale).map((r) => r.item) : all.filter((x) => at === EVERYWHERE || x.category === at)), [items, query, at]);
  const full = several && chosen.length >= most;
  return (
    <Sheet
      titleId="piece-picker"
      i18n={i18n}
      onClose={onClose}
      head={<Title id="piece-picker">{title}</Title>}
      foot={
        several
          ? (close) => (
              <div class="flex items-center justify-between gap-4">
                <p class="text-body-m text-on-surface-variant" role="status">
                  <span class="font-display text-title-l text-on-surface lining-nums">{chosen.length}</span> {chosen.length < least ? t('settings.home.atLeast', { count: least }) : t('settings.home.atMost', { count: most })}
                </p>
                <Button type="button" variant="inverse" class="rounded-full" disabled={chosen.length < least} onClick={() => close(() => onPick(chosen))}>
                  {t('settings.home.use')}
                </Button>
              </div>
            )
          : undefined
      }
    >
      {(close) =>
        all.length ? (
          <>
            <div class="flex shrink-0 flex-col gap-3 px-5 pt-1 pb-3 md:px-6">
              <SearchBar id="pick-piece" size="compact" label={t('products.search')} placeholder={t('products.search')} clearLabel={t('search.clear')} value={words} onInput={setWords} />
              <Departments departments={list} at={query ? undefined : at} onGo={(id) => (setAt(id), setWords(''))} i18n={i18n} />
            </div>
            <div class={SCROLL}>
              {shown.length ? (
                <ul class={GRID}>
                  {shown.map((x, i) => {
                    const place = chosen.indexOf(x.id);
                    const on = place >= 0;
                    return (
                      <li key={x.id} class="animate-rise-in" style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}>
                        <button
                          type="button"
                          data-ripple
                          aria-pressed={on}
                          disabled={full && !on}
                          onClick={() => {
                            haptic(6);
                            if (several) setChosen((all) => (all.includes(x.id) ? all.filter((id) => id !== x.id) : all.length < most ? [...all, x.id] : all));
                            else close(() => onPick([x.id]));
                          }}
                          class="state-layer press-morph group flex w-full flex-col gap-2 rounded-[1.25rem] p-1.5 pb-2.5 text-left disabled:opacity-45 aria-pressed:bg-surface-container-highest"
                        >
                          <span class="relative block aspect-[4/5] w-full overflow-hidden rounded-t-full rounded-b-xl bg-surface-container">
                            {x.image ? <img src={x.image} alt="" loading="lazy" class="size-full object-cover transition-[scale] duration-(--duration-spatial) ease-(--ease-spatial) group-hover:scale-106" /> : <SvgIcon name="image-outline-rounded" class="absolute inset-0 m-auto size-7 text-on-surface-variant" />}
                            {on && (
                              <span key={place} class="absolute right-2 bottom-2 grid size-8 animate-pop-in place-items-center rounded-full bg-inverse-surface font-display text-title-m text-inverse-on-surface lining-nums">
                                {several ? place + 1 : <SvgIcon name="check-rounded" class="size-5" />}
                              </span>
                            )}
                          </span>
                          <span class="flex min-w-0 flex-col px-1">
                            <span class="truncate text-label-m tracking-[0.16em] text-on-surface-variant uppercase">{x.brandName}</span>
                            <span class="line-clamp-2 text-body-m leading-snug font-medium">{x.name}</span>
                            {x.hidden && <span class="text-body-m text-on-surface-variant">{t('products.tag.hidden')}</span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <EmptyShelf icon="search-off-rounded" title={query ? t('products.noMatch', { words: query }) : t('settings.home.noneHere')} text={t('products.noMatchText')} action={query ? t('search.clear') : t('products.everywhere')} onAction={() => (setWords(''), setAt(EVERYWHERE))} />
              )}
            </div>
          </>
        ) : (
          <div class={SCROLL}>
            <EmptyShelf icon="sell-outline-rounded" title={t('settings.home.noPieces')} text={t('settings.home.noPiecesText')} action={t('products.add')} onAction={() => (location.href = href('/admin/products/'))} />
          </div>
        )
      }
    </Sheet>
  );
}

/** A photo to pick: one that is sent from this device, or one of the shop's products. */
export function PhotoSheet({ title, shots, items, departments, picked, see, send, i18n, onPick, onClose }: {
  title: string;
  shots: Shot[];
  items: Item[];
  departments: Department[];
  picked: HomePhoto;
  see: (image: HomePhoto) => string | undefined;
  send: (file: Blob) => Promise<string>;
  i18n: I18n;
  /** `small`: it will look blurred on a large screen. */
  onPick: (image: HomePhoto, small: boolean) => void;
  onClose: () => void;
}) {
  const { t } = i18n;
  const [sending, setSending] = useState<{ url: string; file: File }>();
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const owner = (s: Shot) => items.find((x) => x.id === s.of);
  const { list, at, setAt } = useDepartment(departments, shots.map((s) => owner(s)?.category ?? ''));
  // One whose file cannot be shown is not on offer.
  const shown = shots.filter((s) => see(s.image) && (at === EVERYWHERE || owner(s)?.category === at));
  const post = async (file: File, done: (after: () => void) => void) => {
    setError('');
    setSending({ url: URL.createObjectURL(file), file });
    const fail = (key: string, lost = false) => {
      setError(t(key));
      haptic([30, 40, 30]);
      if (lost) setSending(undefined);
    };
    const ready = await readyPhoto(file);
    if (!ready) return fail('products.error.unreadable', true);
    try {
      const photo = await send(ready.blob);
      haptic([10, 40, 10]);
      done(() => onPick({ photo }, Math.min(ready.width, ready.height) < limits.photoSmall));
    } catch (e) {
      fail(e instanceof AccountError ? e.key : 'products.error.photo');
    }
  };
  const tile = 'relative block aspect-[4/5] w-full overflow-hidden rounded-[1.25rem] bg-surface-container';
  return (
    <Sheet titleId="photo-picker" i18n={i18n} onClose={onClose} head={<Title id="photo-picker">{title}</Title>}>
      {(close) => (
        <>
          <div class="flex shrink-0 flex-col gap-3 px-5 pt-1 pb-3 md:px-6">
            {error && <Notice tone="error">{error}</Notice>}
            <Departments departments={list} at={at} onGo={setAt} i18n={i18n} />
          </div>
          <div class={SCROLL}>
            <input ref={input} type="file" accept="image/*" class="sr-only" tabIndex={-1} aria-label={t('settings.home.sendPhoto')} onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = '';
              if (file) void post(file, close);
            }} />
            <ul class={GRID}>
              <li>
                <button type="button" data-ripple disabled={!!sending && !error} onClick={() => (sending && error ? void post(sending.file, close) : input.current?.click())} class={`${tile} state-layer press-morph border border-dashed border-outline bg-transparent!`}>
                  {sending && <img src={sending.url} alt="" class={`size-full object-cover ${error ? 'opacity-30' : 'opacity-60'}`} />}
                  <span class="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-label-l font-medium" role="status">
                    {sending && !error ? <LoadingIndicator class="size-10" label={t('products.edit.sending')} /> : <SvgIcon name={sending ? 'replay-rounded' : 'add-photo-alternate-outline-rounded'} class="size-8" />}
                    {!sending ? t('settings.home.sendPhoto') : error ? t('courier.retry') : ''}
                  </span>
                </button>
              </li>
              {shown.map((s, i) => (
                <li key={photoKey(s.image)} class="animate-rise-in" style={{ animationDelay: `${Math.min(i, 8) * 35}ms` }}>
                  <button
                    type="button"
                    data-ripple
                    aria-pressed={photoKey(s.image) === photoKey(picked)}
                    aria-label={owner(s)?.name ?? t('products.edit.photo', { number: i + 1 })}
                    onClick={() => (haptic(6), close(() => onPick(s.image, false)))}
                    class={`${tile} state-layer press-morph group ring-offset-2 ring-offset-surface-container-low aria-pressed:ring-2 aria-pressed:ring-on-surface`}
                  >
                    <img src={see(s.image)} alt="" loading="lazy" class="size-full object-cover transition-[scale] duration-(--duration-spatial) ease-(--ease-spatial) group-hover:scale-106" />
                    {photoKey(s.image) === photoKey(picked) && (
                      <span class="absolute right-2 bottom-2 grid size-8 place-items-center rounded-full bg-inverse-surface text-inverse-on-surface">
                        <SvgIcon name="check-rounded" class="size-5" />
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
            {!shown.length && <p class="text-body-m text-on-surface-variant">{t('settings.home.noPhotos')}</p>}
          </div>
        </>
      )}
    </Sheet>
  );
}
