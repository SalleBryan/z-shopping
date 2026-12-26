// What the shop has left: every product with its shelves, those to restock,
// sold out and never counted, and the one picked from them (StockPanel.tsx).
// On wide screens both are side by side; on a phone a product opens over its
// list, and the browser's Back returns to it, as on the Products page.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { alertChannels, peopleIn } from '@/lib/alerts';
import { createI18n, type I18n } from '@/lib/i18n';
import { nameOf, type PlaceDraft, type Places } from '@/lib/places';
import { hasFeature } from '@/lib/plan';
import { factsOf, type Department, type Photo } from '@/lib/piece-draft';
import { onItsWay } from '@/lib/products';
import { rank } from '@/lib/search';
import { byDemand, byNeed, everywhere, inStockList, piecesIn, refillFrom, shelfOf, standOf, stockLists, variantsOf, type ShopStock, type StockAction, type StockList } from '@/lib/stockroom';
import { variantKey } from '@/lib/inventory';
import { ConsoleHead, Doorstep, useDoor, type Inside } from './console-ui';
import { SearchBar, haptic } from './fields';
import { ALL, PlaceRail, PlacesEditor, type Standing } from './places-ui';
import { asked, Departments, EmptyShelf, EVERYWHERE, HiddenTag, PAGE, PieceCard, remember, TAG, useWide } from './product-list';
import { StockPanel, type StockFacts, type StockItem, type Typed } from './StockPanel';
import { MiniShelves, StockRoom } from './stock-visuals';
import { SvgIcon } from './SvgIcon';
import { Button, Notice, Segments, Spinner } from './ui';

const listOf = (id: string | null): StockList => stockLists.find((x) => x === id) ?? stockLists[0];
const EMPTY_ICONS = { all: 'inventory-2-outline-rounded', low: 'check-circle-rounded', gone: 'inventory-2-outline-rounded', open: 'playlist-add-check-rounded', asked: 'notifications-outline-rounded', moving: 'trolley-outline-rounded' } as const;

function StockCard({ item, elsewhere, kept, open, typed, index, i18n, onOpen }: { item: StockItem; /** Pieces other places have of what runs low here. */ elsewhere: number; /** They only refill the shop. */ kept: boolean; open: boolean; typed: boolean; index: number; i18n: I18n; onOpen: () => void }) {
  const { t } = i18n;
  const { at, left, level } = standOf(item);
  const people = peopleIn(item.asked);
  const moving = (item.moves ?? []).reduce((n, m) => n + piecesIn(m.pieces), 0);
  const sizes = item.sizes.map((size) => {
    const counted = item.colors.flatMap((c) => item.left[variantKey(c.id, size)] ?? []);
    return { size, ...(counted.length ? { left: counted.reduce((n, x) => n + x, 0) } : {}) };
  });
  return (
    <PieceCard image={item.image} brand={item.brandName} name={item.name} open={open} index={index} dim={item.hidden} onOpen={onOpen}>
      {level === 'open' ? (
        <span class={`${TAG} border border-dashed border-outline text-on-surface-variant`}>{t('stock.level.open')}</span>
      ) : (
        <>
          <MiniShelves sizes={sizes} />
          <span class="text-label-l font-medium whitespace-nowrap tabular-nums">{level === 'gone' ? t('stock.level.gone') : t(kept ? 'stock.kept' : 'stock.left', { count: left })}</span>
          {level === 'low' && at.gone > 0 && <span class="text-label-m whitespace-nowrap text-on-surface-variant tabular-nums">{t('stock.tag.gone', { count: at.gone, all: item.colors.length * item.sizes.length })}</span>}
        </>
      )}
      {people > 0 && (
        <span class={`${TAG} bg-inverse-surface text-inverse-on-surface tabular-nums`}>
          <SvgIcon name="notifications-active-rounded" class="size-4" />
          {t('stock.asked', { count: people })}
        </span>
      )}
      {elsewhere > 0 && <span class={`${TAG} border border-outline-variant tabular-nums`}>{t('stock.tag.elsewhere', { count: elsewhere })}</span>}
      {moving > 0 && (
        <span class={`${TAG} bg-secondary-container text-on-secondary-container tabular-nums`}>
          <SvgIcon name="trolley-outline-rounded" class="size-4" />
          {t('stock.coming', { count: moving })}
        </span>
      )}
      {item.hidden && <HiddenTag i18n={i18n} />}
      {typed && <span class={`${TAG} bg-secondary-container text-on-secondary-container`}>{t('stock.tag.typed')}</span>}
    </PieceCard>
  );
}

interface Props {
  facts: StockFacts[];
  departments: Department[];
  brands: { id: string; label: string }[];
  photos: string[];
}

function StockPage({ visit, i18n, facts, departments, brands, photos, onLost }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  const { t, l, locale } = i18n;
  const { api, here } = visit;
  const [now, setNow] = useState<Record<string, ShopStock>>();
  const [places, setPlaces] = useState<Places>({ list: [] });
  /** The one place this person works in, if they are kept to one. */
  const mine = here.place;
  const [look, setLook] = useState(() => mine ?? asked().get('place') ?? ALL);
  const [editing, setEditing] = useState(() => asked().has('places') && here.can.includes('settings.edit'));
  const [list, setList] = useState(() => listOf(asked().get('list')));
  const [department, setDepartment] = useState(() => departments.find((d) => d.id === asked().get('in'))?.id ?? EVERYWHERE);
  const [words, setWords] = useState('');
  const [openId, setOpenId] = useState(() => asked().get('id') ?? undefined);
  /** Numbers that are not saved yet, by product. */
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [sent, setSent] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, string>>({});
  const [many, setMany] = useState(PAGE);
  const [error, setError] = useState('');
  const wide = useWide();
  /** Where the list was when a product opened over it, to come back to. */
  const left = useRef<number | undefined>(undefined);
  const query = words.trim();

  const failed = (e: unknown) => {
    // Their role changed, or was taken away, while the page was open.
    if (e instanceof AccountError && ['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(e.key)) onLost();
  };
  const load = (quiet = false) =>
    api.stock().then(
      ({ stock, places, photos }) => (setPlaces(places), setNow(Object.fromEntries(stock.map((p) => [p.id, p]))), setSent((all) => ({ ...all, ...photos })), setError('')),
      (e) => {
        failed(e);
        if (!quiet) setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      },
    );
  useEffect(() => {
    void load();
    void fetch('/product-photos.json').then((r) => r.json()).then(setFiles, () => undefined);
    // Orders and the others in the team change it all day: look again when someone comes back to the page.
    const look = () => void (document.hidden || load(true));
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  useEffect(() => {
    const back = () => setOpenId(asked().get('id') ?? undefined);
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    if (openId || left.current === undefined) return;
    scrollTo({ top: left.current, behavior: 'instant' });
    left.current = undefined;
  }, [openId]);
  // Numbers someone typed are lost with the page: the browser asks first.
  const unsaved = Object.values(typed).some((x) => Object.keys(x.numbers).length);
  useEffect(() => {
    if (!unsaved) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [unsaved]);

  // What the shop has, by the API; what they look like, as the page was built, or as edited since.
  const items = useMemo(() => {
    const built = new Map(facts.map((f) => [f.id, f]));
    const see = (p: Photo) => (p.photo ? sent[p.photo] : files[p.src ?? '']);
    return (
      now &&
      Object.values(now).flatMap(({ card, colors, ...p }): StockItem[] => {
        const f = built.get(p.id);
        if (!card || !colors || !p.sizes || (f && !onItsWay({ ...f, ...p }))) return f ? [{ ...f, ...p, sizes: f.sizes }] : [];
        return [{ ...f, ...factsOf(p.id, card, locale, departments, brands, see), ...p, sizes: p.sizes, colors: colors.map((c) => ({ id: c.id, hex: c.hex, label: l(c.label) })) }];
      })
    );
  }, [now, facts, sent, files]);
  const several = places.list.length > 1;
  /** The place that is looked into; without one, the whole shop. */
  const at = several && places.list.some((p) => p.id === look) ? look : ALL;
  const place = places.list.find((p) => p.id === at);
  /** Each product as it stands there. */
  const seen = useMemo(
    () =>
      (items ?? []).map((x): StockItem => {
        const moves = x.moves?.filter((m) => at === ALL || m.from === at || m.to === at);
        return { ...x, ...(at === ALL ? everywhere(x, places.list) : shelfOf(x, at)), moves };
      }),
    [items, places, at],
  );
  /** Not everything is kept everywhere: a place has what was once counted in it, or is on its way. */
  const isHere = (x: StockItem) => at === ALL || !!x.moves?.length || variantsOf(x).some((v) => x.left[v] !== undefined);
  const lists = stockLists.filter((id) => (id === 'moving' ? several : id === 'asked' ? alertChannels().length > 0 : id !== 'open' || at === ALL));
  const inView = (x: StockItem) => isHere(x) && inStockList(x, list) && (department === EVERYWHERE || x.category === department);
  const shown = useMemo(() => {
    if (query) return rank(seen, query, locale).map((r) => r.item);
    const some = seen.filter(inView);
    return list === 'low' ? some.sort(byNeed) : list === 'asked' ? some.sort(byDemand) : some;
  }, [seen, query, list, department]);
  const count = (id: StockList) => seen.filter((x) => isHere(x) && inStockList(x, id)).length;
  const labelOf = (id: string) => departments.find((d) => d.id === id)?.label ?? '';

  if (!items)
    return error ? (
      <div class="flex flex-col items-start gap-3 pt-4">
        <Notice tone="error">{error}</Notice>
        <Button type="button" variant="tonal" class="rounded-full" onClick={() => void load()}>
          {t('courier.retry')}
        </Button>
      </div>
    ) : (
      <Spinner label={t('common.loading')} />
    );

  const open = items.find((x) => x.id === (openId ?? (wide ? shown[0]?.id : undefined)));
  const pick = (id: string, over = !wide && !openId) => {
    if (over) left.current = scrollY;
    setOpenId(id);
    remember({ id }, over ? 'push' : 'replace');
    if (!wide) scrollTo({ top: 0, behavior: 'instant' });
  };
  const close = () => {
    // The way back in the browser and the one on the page are the same step.
    if (left.current !== undefined) return history.back();
    setOpenId(undefined);
    remember({ id: null }, 'replace');
  };
  const go = (to: { list?: StockList; in?: string; place?: string }) => {
    const where = { list, in: department, place: at, ...to };
    if (where.place !== ALL && where.list === 'open') where.list = 'all';
    setLook(where.place);
    setList(where.list);
    setDepartment(where.in);
    setWords('');
    setMany(PAGE);
    setOpenId(undefined);
    remember({ list: where.list === stockLists[0] ? null : where.list, in: where.in === EVERYWHERE ? null : where.in, place: where.place === ALL || mine ? null : where.place, id: null }, 'replace');
  };
  const act = async (action: StockAction) => {
    try {
      const after = await api.setStock(action);
      // It stays open, also when it has just left the list it was picked from.
      if (openId !== after.id) setOpenId(after.id), remember({ id: after.id }, 'replace');
      setNow((all) => ({ ...all, [after.id]: after }));
      return after;
    } catch (e) {
      failed(e);
      if (e instanceof AccountError && e.key === 'stock.error.changed') await load(true);
      throw e;
    }
  };

  const manage = (on: boolean) => (setEditing(on), remember({ places: on ? '1' : null }, 'replace'), scrollTo({ top: 0, behavior: 'instant' }));
  const savePlaces = async (wanted: PlaceDraft[], rev?: string) => {
    try {
      await api.setPlaces(wanted, rev).then(setPlaces);
      // What customers can buy depends on it.
      await load(true);
    } catch (e) {
      failed(e);
      if (e instanceof AccountError && e.key === 'places.error.changed') await load(true);
      throw e;
    }
  };
  if (editing)
    return (
      <div class="flex flex-col gap-4 pt-4">
        <ConsoleHead page="stock" can={here.can} photos={photos} i18n={i18n} />
        <PlacesEditor places={places} i18n={i18n} onSave={savePlaces} onClose={() => manage(false)} />
      </div>
    );
  /** Only an owner or a manager says where the stock is, in a plan with several places. */
  const mayManage = here.can.includes('settings.edit') && (several || hasFeature('warehouses'));
  const stands = Object.fromEntries(
    places.list.map((p): [string, Standing] => [
      p.id,
      {
        left: items.reduce((n, x) => n + piecesIn(shelfOf(x, p.id).left), 0),
        coming: items.reduce((n, x) => n + (x.moves ?? []).filter((m) => m.to === p.id).reduce((k, m) => k + piecesIn(m.pieces), 0), 0),
      },
    ]),
  );

  const order = (id: string) => items.findIndex((x) => x.id === id);
  const uncounted = list === 'open' && !query && open ? shown.filter((x) => x.id !== open.id) : [];
  const after = uncounted.find((x) => order(x.id) > order(open!.id)) ?? uncounted[0];
  const detail = open && (
    <StockPanel
      key={`${open.id} ${at}`}
      item={open}
      places={places.list}
      start={at === ALL ? undefined : at}
      mine={mine}
      department={labelOf(open.category)}
      typed={typed[open.id]}
      onTyped={(to) =>
        setTyped((all) => {
          const { [open.id]: _, ...rest } = all;
          return to ? { ...rest, [open.id]: to } : rest;
        })
      }
      i18n={i18n}
      act={act}
      onBack={wide ? undefined : close}
      next={after && { name: after.name, go: () => pick(after.id, false) }}
    />
  );
  if (!wide && detail) return detail;

  const back = query ? t('search.clear') : department !== EVERYWHERE && count(list) ? t('products.everywhere') : list !== 'all' ? t('products.back') : at !== ALL && !mine ? t('places.all') : undefined;
  const emptyWords = query
    ? [t('products.noMatch', { words: query }), t('products.noMatchText')]
    : department !== EVERYWHERE && count(list)
      ? [t('products.empty.department', { department: labelOf(department) }), t('products.empty.departmentText')]
      : at !== ALL && !seen.some(isHere)
        ? [t('stock.empty.place.title', { place: nameOf(places.list, at, t) }), t(mine ? 'stock.empty.place.textMine' : 'stock.empty.place.text')]
        : [t(`stock.empty.${list}.title`), t(`stock.empty.${list}.text`)];

  return (
    <div class="flex flex-col gap-4 pt-4">
      <ConsoleHead page="stock" can={here.can} photos={photos} i18n={i18n}>
        <SearchBar id="stock-search" size="compact" label={t('products.search')} placeholder={t('products.searchHint')} clearLabel={t('search.clear')} value={words} onInput={(x) => (setWords(x), setMany(PAGE), setOpenId(undefined))} />
      </ConsoleHead>
      {several && !mine && <PlaceRail places={places.list} at={at} total={items.reduce((n, x) => n + (x.hidden ? 0 : piecesIn(everywhere(x, places.list).left)), 0)} stands={stands} onGo={(id) => go({ place: id })} onManage={mayManage ? () => manage(true) : undefined} i18n={i18n} />}
      <div class="flex min-w-0 flex-col gap-3 min-[76rem]:flex-row min-[76rem]:items-center min-[76rem]:justify-between">
        <Segments value={query ? ('' as StockList) : list} label={t('products.lists')} options={lists.map((id) => ({ id, label: t(`stock.list.${id}`), count: count(id) }))} onChange={(id) => go({ list: id })} />
        <Departments departments={departments.filter((d) => items.some((x) => x.category === d.id))} at={query ? undefined : department} onGo={(id) => go({ in: id })} i18n={i18n} />
      </div>
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)] lg:gap-6">
        <div class={`flex min-w-0 flex-col gap-3 ${open ? '' : 'lg:col-span-2'} lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1.5 [scrollbar-color:var(--color-outline-variant)_transparent] [scrollbar-width:thin]`}>
          {!query && list === 'all' && department === EVERYWHERE && <StockRoom stands={seen.filter((x) => !x.hidden && isHere(x)).map(standOf)} place={mine && place ? nameOf(places.list, place.id, t) : undefined} kept={place?.sends === false} onPlaces={!several && mayManage ? () => manage(true) : undefined} i18n={i18n} />}
          {shown.length > 0 ? (
            <ul class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:max-lg:grid-cols-2" aria-label={query ? t('products.found') : t(`stock.list.${list}`)}>
              {shown.slice(0, many).map((x, i) => (
                <StockCard key={x.id} item={x} kept={place?.sends === false} elsewhere={!place?.sends ? 0 : piecesIn(refillFrom(items.find((y) => y.id === x.id)!, at, places.list, variantsOf(x))?.pieces ?? {})} open={x.id === open?.id} typed={!!Object.keys(typed[x.id]?.numbers ?? {}).length} index={i} i18n={i18n} onOpen={() => (pick(x.id), haptic(6))} />
              ))}
            </ul>
          ) : (
            <EmptyShelf
              icon={query ? 'search-off-rounded' : EMPTY_ICONS[list]}
              title={emptyWords[0]!}
              text={emptyWords[1]!}
              action={back}
              onAction={() => (query ? setWords('') : go(count(list) ? { in: EVERYWHERE } : list !== 'all' || mine ? { list: 'all', in: EVERYWHERE } : { in: EVERYWHERE, place: ALL }))}
            />
          )}
          {shown.length > many && (
            <Button type="button" variant="tonal" class="shrink-0 self-center rounded-full" onClick={() => setMany((n) => n + PAGE)}>
              {t('admin.more')}
            </Button>
          )}
        </div>
        {wide && detail}
      </div>
    </div>
  );
}

export default function AdminStock({ locale, ...rest }: Props & { locale: string }) {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('stock', i18n);
  return door.state === 'in' ? <StockPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
