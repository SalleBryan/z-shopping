// The header's search. It knows the page it sits on: in the bag it looks
// through your bag first, in favourites through your favourites, on a shop
// or product page through that department, on account pages through what
// you have looked at, and only then through the whole shop, under a
// divider. As you type it guesses the rest of the word (Tab or the right
// arrow accepts), highlights what matched, and forgives typos. On phones it
// opens as a full-screen sheet. Ranking lives in src/lib/search.ts.
import type { ComponentChildren } from 'preact';
import { useStore } from '@nanostores/preact';
import { persistentAtom } from '@nanostores/persistent';
import { createPortal } from 'preact/compat';
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import SEARCH from '@/data/search.json';
import { createI18n } from '@/lib/i18n';
import { complete, highlight, rank, soldOutLast } from '@/lib/search';
import { loadIndex } from '@/lib/search-index';
import { $cart } from '@/stores/cart';
import { $favorites } from '@/stores/favorites';
import { $history, $historyOn } from '@/stores/history';
import type { SearchEntry } from './SearchView';
import { SearchBar, haptic } from './fields';
import { SvgIcon } from './SvgIcon';

/** Where the page-first results come from. */
export type SearchScope = { kind: 'none' } | { kind: 'cart' } | { kind: 'favorites' } | { kind: 'history' } | { kind: 'category'; id: string; label: string };

const $recent = persistentAtom<string[]>('shop:recent-searches', [], {
  encode: JSON.stringify,
  decode: (v) => {
    try {
      const list: unknown = JSON.parse(v);
      return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  },
});

type Row = { kind: 'product'; entry: SearchEntry; note?: string } | { kind: 'recent'; query: string } | { kind: 'all' };

export default function HeaderSearch({ locale, scope }: { locale: string; scope: SearchScope }) {
  const i18n = createI18n(locale);
  const { t, href, size } = i18n;
  const id = useId();
  const [entries, setEntries] = useState<SearchEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [active, setActive] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const sheetInput = useRef<HTMLInputElement>(null);
  const sheetEl = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const cart = useStore($cart);
  const favorites = useStore($favorites);
  const history = useStore($history);
  const historyOn = useStore($historyOn);
  const recent = useStore($recent);

  const asked = useRef(false);
  const ensureIndex = () => {
    if (asked.current) return;
    asked.current = true;
    loadIndex<SearchEntry>(href('/search-index.json'), setEntries).catch(() => setFailed(true));
  };

  // What this page contributes first, with a short note per piece.
  const context = useMemo((): { title: string; items: { entry: SearchEntry; note?: string }[] } => {
    const byId = new Map((entries ?? []).map((e) => [e.id, e]));
    const pick = (ids: string[], note?: (id: string) => string | undefined) =>
      [...new Set(ids)].map((pid) => byId.get(pid)).filter((e): e is SearchEntry => !!e).map((entry) => ({ entry, note: note?.(entry.id) }));
    switch (scope.kind) {
      case 'cart':
        return {
          title: t('headerSearch.inBag'),
          items: pick(
            cart.map((c) => c.id),
            (pid) => cart.filter((c) => c.id === pid).map((c) => t('headerSearch.bagLine', { size: size(c.size), qty: c.quantity })).join(' · '),
          ),
        };
      case 'favorites':
        return { title: t('headerSearch.inFavorites'), items: pick(favorites.map((f) => f.id)) };
      case 'history':
        return { title: t('headerSearch.inHistory'), items: historyOn ? pick(history.map((h) => h.id)) : [] };
      case 'category':
        return { title: t('headerSearch.inCategory', { category: scope.label }), items: soldOutLast((entries ?? []).filter((e) => e.category === scope.id)).map((entry) => ({ entry })) };
      default:
        return { title: '', items: [] };
    }
  }, [entries, scope, cart, favorites, history, historyOn, locale]);

  const q = query.trim();
  const ranked = useMemo(() => (q && entries ? rank(entries, query, locale) : []), [entries, query]);
  const ghost = useMemo(() => complete(ranked, query, locale), [ranked, query]);
  const contextIds = new Set(context.items.map((c) => c.entry.id));
  const notes = new Map(context.items.map((c) => [c.entry.id, c.note]));
  const pageHits = q ? ranked.filter((r) => contextIds.has(r.item.id)).slice(0, SEARCH.header.pageResults) : context.items.slice(0, SEARCH.header.pageResults).map((c) => ({ item: c.entry }));
  const shopHits = q
    ? ranked.filter((r) => !contextIds.has(r.item.id)).slice(0, SEARCH.header.shopResults)
    : context.items.length
      ? []
      : soldOutLast((entries ?? []).filter((e) => e.tag === 'new')).slice(0, SEARCH.header.shopResults).map((item) => ({ item }));

  const rows: Row[] = [
    ...(!q ? recent.slice(0, SEARCH.header.recentSearches).map((r) => ({ kind: 'recent' as const, query: r })) : []),
    ...pageHits.map((h) => ({ kind: 'product' as const, entry: h.item, note: notes.get(h.item.id) })),
    ...shopHits.map((h) => ({ kind: 'product' as const, entry: h.item })),
    ...(q && ranked.length ? [{ kind: 'all' as const }] : []),
  ];
  const recentCount = !q ? Math.min(recent.length, SEARCH.header.recentSearches) : 0;

  useEffect(() => setActive(-1), [query]);

  // Close the dropdown when focus or a click leaves it.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  useEffect(() => setMounted(true), []);

  // The phone sheet locks the page behind it while open.
  useEffect(() => {
    if (!sheet) return;
    document.documentElement.style.overflow = 'hidden';
    return () => void (document.documentElement.style.overflow = '');
  }, [sheet]);

  // Phones raise the keyboard only for a field focused during the tap itself,
  // so the sheet stays mounted (inert while closed) and is focused right here.
  const openSheet = () => {
    if (sheetEl.current) sheetEl.current.inert = false;
    sheetInput.current?.focus({ preventScroll: true });
    setSheet(true);
    ensureIndex();
    haptic(6);
  };
  const closeSheet = () => (setSheet(false), setQuery(''));

  const remember = (text: string) => {
    const v = text.trim();
    if (v) $recent.set([v, ...$recent.get().filter((r) => r.toLocaleLowerCase(locale) !== v.toLocaleLowerCase(locale))].slice(0, 8));
  };
  const go = (path: string) => {
    haptic(6);
    location.assign(href(path));
  };
  const submit = (text = query) => {
    const v = text.trim();
    if (!v) return;
    remember(v);
    go(`/search/?q=${encodeURIComponent(v)}`);
  };
  const choose = (row: Row) => {
    if (row.kind === 'recent') return (setQuery(row.query), (sheet ? sheetInput : input).current?.focus());
    if (row.kind === 'all') return submit();
    remember(query);
    go(row.entry.path);
  };
  const acceptGhost = () => {
    if (!ghost) return false;
    setQuery(ghost);
    haptic(4);
    return true;
  };
  const onKey = (e: KeyboardEvent) => {
    const el = e.currentTarget as HTMLInputElement;
    if (e.key === 'ArrowDown') (e.preventDefault(), setOpen(true), setActive((a) => Math.min(rows.length - 1, a + 1)));
    else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(-1, a - 1)));
    else if ((e.key === 'Tab' && !e.shiftKey && ghost) || (e.key === 'ArrowRight' && el.selectionStart === query.length && ghost)) {
      if (acceptGhost()) e.preventDefault();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const row = rows[active];
      row ? choose(row) : submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (query) setQuery('');
      else (setOpen(false), sheet && closeSheet());
    }
  };

  const listId = `${id}-results`;
  const fieldProps = (ref: typeof input) => ({
    id: `${id}-${ref === input ? 'field' : 'sheet'}`,
    inputRef: ref,
    label: t('search.label'),
    value: query,
    ghost,
    onInput: (v: string) => (setQuery(v), setOpen(true), ensureIndex()),
    clearLabel: t('search.clear'),
    role: 'combobox',
    'aria-expanded': open || sheet,
    'aria-controls': listId,
    'aria-autocomplete': 'both',
    'aria-activedescendant': active >= 0 ? `${id}-row-${active}` : undefined,
    onKeyDown: onKey,
    onFocus: () => (setOpen(true), ensureIndex()),
    name: 'q',
  });

  const results = (
    <Results
      id={listId}
      rowId={(n) => `${id}-row-${n}`}
      rows={rows}
      active={active}
      setActive={setActive}
      choose={choose}
      query={q}
      total={ranked.length}
      recentCount={recentCount}
      pageCount={pageHits.length}
      pageTitle={context.title}
      shopTitle={q ? (context.title ? t('headerSearch.fromShop') : '') : t('headerSearch.newArrivals')}
      loading={!entries && !failed}
      failed={failed}
      onClearRecent={() => $recent.set([])}
      i18n={i18n}
    />
  );

  return (
    <div ref={root} class="relative w-full">
      {/* Phones: an icon that opens the full-screen sheet */}
      <button
        type="button"
        data-ripple
        class="state-layer press-morph relative grid size-10 place-items-center text-on-surface-variant transition-colors hover:text-on-surface sm:hidden"
        aria-label={t('nav.search')}
        data-tooltip={t('nav.search')}
        aria-haspopup="dialog"
        onClick={openSheet}
      >
        <SvgIcon name="search-rounded" class="size-6" />
      </button>

      {/* Wider screens: the hairline field with its dropdown */}
      <form action={href('/search/')} method="get" role="search" class="hidden w-full max-w-80 sm:block" onSubmit={(e) => (e.preventDefault(), submit())}>
        <SearchBar size="hairline" placeholder={t('nav.search')} {...fieldProps(input)} />
      </form>
      <div
        class={`absolute top-[calc(100%+0.75rem)] left-0 z-50 hidden w-[min(40rem,calc(100vw-2rem))] origin-top-left overflow-hidden rounded-[1.75rem] border border-outline-variant/60 bg-surface-container-low/95 shadow-[0_32px_64px_-32px_rgb(0_0_0/0.5)] backdrop-blur-xl transition-[opacity,scale,translate,visibility] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) sm:block ${
          open && !sheet ? 'visible translate-y-0 scale-100 opacity-100' : 'invisible -translate-y-1 scale-[0.98] opacity-0'
        }`}
      >
        <div class="max-h-[min(34rem,calc(100dvh-8rem))] overflow-y-auto overscroll-contain">{open && !sheet && results}</div>
      </div>

      {/* The phone sheet, rendered on <body>: the header's blur would otherwise trap it. */}
      {mounted &&
        createPortal(
        <div
          ref={sheetEl}
          role="dialog"
          aria-modal="true"
          aria-label={t('nav.search')}
          inert={!sheet}
          class={`fixed inset-0 z-[70] flex flex-col bg-surface/95 backdrop-blur-xl transition-opacity duration-(--duration-effects) ease-(--ease-effects) sm:hidden ${sheet ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
        >
          <div class={`flex items-center gap-2 border-b border-outline-variant/60 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] transition-transform duration-(--duration-spatial) ease-(--ease-spatial) ${sheet ? 'translate-y-0' : '-translate-y-3'}`}>
            <button
              type="button"
              data-ripple
              class="state-layer press-morph grid size-11 shrink-0 place-items-center rounded-full text-on-surface-variant"
              aria-label={t('common.back')}
              onClick={closeSheet}
            >
              <SvgIcon name="arrow-back-rounded" class="size-6" />
            </button>
            <form action={href('/search/')} method="get" role="search" class="min-w-0 flex-1" onSubmit={(e) => (e.preventDefault(), submit())}>
              <SearchBar size="compact" placeholder={t('search.placeholder')} {...fieldProps(sheetInput)} />
            </form>
          </div>
          <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[env(safe-area-inset-bottom)]">{sheet && results}</div>
        </div>,
          document.body,
        )}
    </div>
  );
}

function Results({
  id,
  rowId,
  rows,
  active,
  setActive,
  choose,
  query,
  total,
  recentCount,
  pageCount,
  pageTitle,
  shopTitle,
  loading,
  failed,
  onClearRecent,
  i18n,
}: {
  id: string;
  rowId: (n: number) => string;
  rows: Row[];
  active: number;
  setActive: (n: number) => void;
  choose: (row: Row) => void;
  query: string;
  /** Every match, of which the first are shown. */
  total: number;
  recentCount: number;
  pageCount: number;
  pageTitle: string;
  shopTitle: string;
  loading: boolean;
  failed: boolean;
  onClearRecent: () => void;
  i18n: ReturnType<typeof createI18n>;
}) {
  const { t, price, locale } = i18n;
  const products = rows.filter((r) => r.kind === 'product').length;
  if (failed) return <p class="p-6 text-body-m text-on-surface-variant">{t('search.failed')}</p>;
  if (loading)
    return (
      <div class="flex flex-col gap-2 p-4" aria-busy="true">
        {[0, 1, 2].map((n) => (
          <div key={n} class="flex animate-pulse items-center gap-3 rounded-2xl p-2">
            <span class="size-14 rounded-xl bg-surface-container-high" />
            <span class="flex flex-1 flex-col gap-2">
              <span class="h-2.5 w-20 rounded-full bg-surface-container-high" />
              <span class="h-3 w-40 rounded-full bg-surface-container-high" />
            </span>
          </div>
        ))}
      </div>
    );

  const header = (text: string, extra?: ComponentChildren) => (
    <div class="flex items-center justify-between gap-3 px-5 pt-4 pb-1.5">
      <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{text}</span>
      {extra}
    </div>
  );
  let n = -1;
  const row = (r: Row, k: number) => {
    n += 1;
    const i = n;
    const on = i === active;
    const base = `group mx-2 flex cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 transition-colors duration-(--duration-effects) ${on ? 'bg-surface-container-highest' : ''}`;
    const common = { id: rowId(i), role: 'option' as const, 'aria-selected': on, onPointerEnter: () => setActive(i), onClick: () => choose(r), style: { animationDelay: `${Math.min(k, 8) * 24}ms` } };
    if (r.kind === 'recent')
      return (
        <li key={`r-${r.query}`} {...common} class={`${base} animate-rise-in py-2.5`}>
          <SvgIcon name="schedule-outline-rounded" class="size-5 shrink-0 text-on-surface-variant" />
          <span class="flex-1 truncate text-body-l">{r.query}</span>
          <SvgIcon name="arrow-forward-rounded" class="size-4 shrink-0 -rotate-45 text-on-surface-variant opacity-0 transition-opacity group-hover:opacity-100" />
        </li>
      );
    if (r.kind === 'all')
      return (
        <li key="all" {...common} class={`${base} my-2 animate-rise-in justify-between border-t border-outline-variant/50 pt-3`}>
          <span class="truncate text-label-l">{t('headerSearch.seeAll', { query })}</span>
          <SvgIcon name="arrow-forward-rounded" class="size-5 shrink-0 transition-transform group-hover:translate-x-1" />
        </li>
      );
    const e = r.entry;
    return (
      <li key={e.id} {...common} class={`${base} animate-rise-in`}>
        <span class="relative size-14 shrink-0 overflow-hidden rounded-xl bg-surface-container">
          <img src={e.image} alt="" loading="lazy" class={`size-full object-cover transition-transform duration-(--duration-spatial) ease-(--ease-spatial) group-hover:scale-110 ${e.soldOut ? 'opacity-60 grayscale' : ''}`} />
        </span>
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate text-label-m tracking-[0.16em] text-on-surface-variant uppercase">
            {highlight(e.brandName, query, locale).map((p, j) => (
              <span key={j} class={p.hit ? 'text-on-surface' : ''}>
                {p.text}
              </span>
            ))}
          </span>
          <span class="truncate font-display text-title-m">
            {highlight(e.name, query, locale).map((p, j) => (
              <span key={j} class={p.hit ? 'text-primary' : 'text-on-surface/85'}>
                {p.text}
              </span>
            ))}
          </span>
          <span class="truncate text-body-s text-on-surface-variant">{r.note ?? e.subcategory}</span>
        </span>
        <span class="flex shrink-0 flex-col items-end gap-0.5">
          <span class="text-body-m font-medium whitespace-nowrap tabular-nums">{price(e.price)}</span>
          {e.soldOut && <span class="text-label-m text-on-surface-variant">{t('product.soldOut')}</span>}
        </span>
      </li>
    );
  };

  const recentRows = rows.slice(0, recentCount);
  const pageRows = rows.filter((r) => r.kind === 'product').slice(0, pageCount);
  const shopRows = rows.filter((r) => r.kind === 'product').slice(pageCount);
  const allRow = rows.find((r) => r.kind === 'all');

  return (
    <div class="pb-2">
      <p class="sr-only" aria-live="polite">
        {query ? t('search.results', { count: total }) : ''}
      </p>
      <ul id={id} role="listbox" aria-label={t('search.label')}>
        {recentRows.length > 0 && (
          <li role="presentation">
            {header(
              t('headerSearch.recent'),
              <button type="button" class="text-label-m tracking-[0.14em] text-on-surface-variant uppercase underline-offset-4 hover:text-on-surface hover:underline" onClick={onClearRecent}>
                {t('headerSearch.clearRecent')}
              </button>,
            )}
            <ul role="presentation">{recentRows.map(row)}</ul>
          </li>
        )}
        {pageRows.length > 0 && (
          <li role="presentation">
            {header(pageTitle)}
            <ul role="presentation">{pageRows.map(row)}</ul>
          </li>
        )}
        {shopRows.length > 0 && (
          <li role="presentation">
            {/* The divider between this page's pieces and the rest of the shop */}
            {pageRows.length > 0 ? (
              <div class="mx-5 mt-3 flex items-center gap-3" role="separator">
                <span class="h-px flex-1 bg-outline-variant/70" />
                <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{shopTitle || t('headerSearch.fromShop')}</span>
                <span class="h-px flex-1 bg-outline-variant/70" />
              </div>
            ) : (
              shopTitle && header(shopTitle)
            )}
            <ul role="presentation" class="pt-1.5">{shopRows.map(row)}</ul>
          </li>
        )}
        {allRow && row(allRow, 0)}
      </ul>
      {query && products === 0 && (
        <div class="flex animate-rise-in flex-col items-center gap-2 px-6 py-10 text-center">
          <SvgIcon name="search-rounded" class="size-8 text-on-surface-variant" />
          <p class="font-display text-title-l">{t('headerSearch.none', { query })}</p>
          <p class="text-body-m text-on-surface-variant">{t('headerSearch.noneHint')}</p>
        </div>
      )}
      {!query && rows.length === 0 && <p class="px-6 py-8 text-center text-body-m text-on-surface-variant">{t('headerSearch.start')}</p>}
    </div>
  );
}
