// The shop's products: every one, those whose price is still an example,
// those waiting to be published, and those off sale; the one picked from them
// (AdminProduct.tsx); and the editor over both (AdminPiece.tsx). On wide
// screens both are side by side; on a phone a product opens over its list, and
// the browser's Back returns to it.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { createI18n, type I18n } from '@/lib/i18n';
import { factsOf, type Department, type Opened, type Photo } from '@/lib/piece-draft';
import { inList, onItsWay, productLists, toCheck, type ProductAction, type ProductFacts, type ProductList, type ShopProduct } from '@/lib/products';
import { rank } from '@/lib/search';
import { shop } from '@/lib/shop';
import { PieceEditor, type Step } from './AdminPiece';
import { AdminProduct, type Item } from './AdminProduct';
import { ConsoleHead, Doorstep, useDoor, type Inside } from './console-ui';
import { SearchBar, haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { Button, Notice, Segments, Spinner } from './ui';

const WIDE = '(min-width: 64rem)';
/** As many cards at a time as someone looks through. */
const PAGE = 24;
const EVERYWHERE = 'every';
/** In the address, in place of an id: a product that has none yet. */
const NEW = 'new';
const asked = () => new URLSearchParams(location.search);
const listOf = (id: string | null): ProductList => productLists.find((x) => x === id) ?? productLists[0];

/** Keeps what is on screen in the address, so a reload or Back finds it again. */
function remember(set: Record<string, string | null>, how: 'push' | 'replace') {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(set)) v ? url.searchParams.set(k, v) : url.searchParams.delete(k);
  history[how === 'push' ? 'pushState' : 'replaceState'](history.state, '', url);
}

function ProductCard({ item, open, index, i18n: { t, money }, onOpen }: { item: Item; open: boolean; index: number; i18n: I18n; onOpen: () => void }) {
  const tag = 'inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-label-m font-medium whitespace-nowrap';
  return (
    <li class="animate-rise-in" style={{ animationDelay: `${Math.min(index % PAGE, 8) * 40}ms` }}>
      <button
        type="button"
        data-ripple
        aria-current={open || undefined}
        onClick={onOpen}
        class={`state-layer group grid h-full w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-[1.5rem] border p-3.5 text-left transition-[border-color,background-color] duration-(--duration-effects) ${open ? 'border-on-surface bg-surface-container-low' : 'border-outline-variant/60 bg-surface hover:border-outline'}`}
      >
        <span class="h-20 w-16 overflow-hidden rounded-t-full rounded-b-lg bg-surface-container">
          {item.image ? <img src={item.image} alt="" width={64} height={80} loading="lazy" class={`size-full object-cover transition-[scale,filter,opacity] duration-(--duration-spatial) ease-(--ease-spatial) group-hover:scale-108 ${item.hidden ? 'opacity-55 grayscale' : ''}`} /> : <SvgIcon name="add-photo-alternate-outline-rounded" class="m-5 mt-7 size-6 text-on-surface-variant" />}
        </span>
        <span class="flex min-w-0 flex-col gap-1">
          {item.brandName && <span class="truncate text-label-m tracking-[0.18em] text-on-surface-variant uppercase">{item.brandName}</span>}
          <span class="line-clamp-2 text-title-m leading-snug font-medium">{item.name || t('products.edit.unnamed')}</span>
          <span class="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
            <span class={`font-display text-title-m whitespace-nowrap lining-nums tabular-nums ${item.hidden ? 'text-on-surface-variant' : ''}`}>{item.price ? money(String(item.price), shop.currency) : t('products.noPrice')}</span>
            {item.hidden && (
              <span class={`${tag} bg-inverse-surface text-inverse-on-surface`}>
                <SvgIcon name="visibility-off-outline-rounded" class="size-4" />
                {t('products.tag.hidden')}
              </span>
            )}
            {item.draft && (
              <span class={`${tag} bg-secondary-container text-on-secondary-container`}>
                <SvgIcon name="edit-note-rounded" class="size-4" />
                {t(item.draft.new ? 'products.tag.new' : 'products.tag.draft')}
              </span>
            )}
            {toCheck(item) && <span class={`${tag} border border-outline-variant text-on-surface-variant`}>{t('products.tag.check')}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

/** The first card of the list: a new product. */
const AddCard = ({ onAdd, i18n: { t } }: { onAdd: () => void; i18n: I18n }) => (
  <li class="animate-rise-in">
    <button type="button" data-ripple onClick={onAdd} class="state-layer group grid h-full w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-[1.5rem] border border-dashed border-outline p-3.5 text-left transition-colors duration-(--duration-effects) hover:border-on-surface">
      <span class="grid h-20 w-16 place-items-center rounded-t-full rounded-b-lg bg-inverse-surface text-inverse-on-surface">
        <SvgIcon name="add-rounded" class="size-7 transition-[rotate] duration-(--duration-spatial) ease-(--ease-spatial) group-hover:rotate-90" />
      </span>
      <span class="flex min-w-0 flex-col gap-1">
        <span class="text-title-m font-medium">{t('products.add')}</span>
        <span class="text-body-m text-on-surface-variant">{t('products.add.text')}</span>
      </span>
    </button>
  </li>
);

/** How far the shop is with giving its products their real prices. */
function Checked({ items, i18n: { t } }: { items: Item[]; i18n: I18n }) {
  const all = items.filter((x) => x.placeholder);
  const done = all.length - all.filter(toCheck).length;
  return (
    <div class="flex flex-col gap-2 rounded-[1.25rem] bg-surface-container-low p-4" data-tooltip={t('products.checkedTip')}>
      <span class="text-label-l font-medium">{t('products.checked', { done, all: all.length })}</span>
      <span aria-hidden="true" class="h-1.5 overflow-hidden rounded-full bg-outline-variant/60">
        <span class="block h-full rounded-full bg-brand transition-[width] duration-(--duration-spatial) ease-(--ease-spatial)" style={{ width: `${(done / all.length) * 100}%` }} />
      </span>
    </div>
  );
}

/** A list with nothing in it: what will be there, and where to look instead. */
function EmptyList({ list, query, department, i18n: { t }, onAll, onClear }: { list: ProductList; query: string; department?: string; i18n: I18n; onAll: () => void; onClear: () => void }) {
  const [title, text] = query
    ? [t('products.noMatch', { words: query }), t('products.noMatchText')]
    : department
      ? [t('products.empty.department', { department }), t('products.empty.departmentText')]
      : [t(`products.empty.${list}.title`), t(`products.empty.${list}.text`)];
  const icon = query ? 'search-off-rounded' : list === 'check' ? 'price-check-rounded' : list === 'draft' ? 'edit-note-rounded' : list === 'hidden' ? 'visibility-outline-rounded' : 'sell-outline-rounded';
  return (
    <section class="lux-banner relative isolate flex animate-rise-in flex-col items-center gap-3 overflow-clip rounded-[1.75rem] px-6 py-9 text-center">
      <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
      <span class="grid h-20 w-16 place-items-center rounded-t-full rounded-b-lg bg-surface text-brand ring-1 ring-brand/40">
        <SvgIcon name={icon} class="size-7" />
      </span>
      <h2 class="font-display text-headline-s">{title}</h2>
      <p class="max-w-prose text-body-m text-on-surface-variant">{text}</p>
      {(query || department || list !== 'all') && (
        <Button type="button" variant="tonal" class="rounded-full" onClick={query ? onClear : onAll}>
          {t(query ? 'search.clear' : department ? 'products.everywhere' : 'products.back')}
        </Button>
      )}
    </section>
  );
}

interface Props {
  facts: ProductFacts[];
  departments: Department[];
  brands: { id: string; label: string }[];
  photos: string[];
}

function ProductsPage({ visit, i18n, facts, departments, brands, photos, onLost }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  const { t, locale } = i18n;
  const { api, here } = visit;
  const [now, setNow] = useState<Record<string, ShopProduct>>();
  const [list, setList] = useState(() => listOf(asked().get('list')));
  const [department, setDepartment] = useState(() => departments.find((d) => d.id === asked().get('in'))?.id ?? EVERYWHERE);
  const [words, setWords] = useState('');
  const [openId, setOpenId] = useState(() => asked().get('id') ?? undefined);
  /** Whose texts and photos are being edited, by its id or NEW; `key` stays while a new one is given its id. */
  const [editing, setEditing] = useState(() => {
    const id = asked().get('edit');
    return id ? { id, key: 0, start: undefined as Step | undefined } : undefined;
  });
  /** Where to see the photos that were sent, and those of the shop's files. */
  const [sent, setSent] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, string>>({});
  const [many, setMany] = useState(PAGE);
  const [error, setError] = useState('');
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches);
  /** Where the list was when a product opened over it, to come back to. */
  const left = useRef<number | undefined>(undefined);
  /** The editor was opened from here, so Back leaves it. */
  const came = useRef(false);
  const query = words.trim();

  useEffect(() => {
    const media = matchMedia(WIDE);
    const change = () => setWide(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);

  const failed = (e: unknown) => {
    // Their role changed, or was taken away, while the page was open.
    if (e instanceof AccountError && ['admin.error.staff', 'admin.error.role', 'admin.error.two-step', 'auth.error.signed-out'].includes(e.key)) onLost();
  };
  const load = (quiet = false) =>
    api.products().then(
      ({ products, photos }) => (setNow(Object.fromEntries(products.map((p) => [p.id, p]))), setSent((all) => ({ ...all, ...photos })), setError('')),
      (e) => {
        failed(e);
        if (!quiet) setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      },
    );
  useEffect(() => {
    void load();
    void fetch('/product-photos.json').then((r) => r.json()).then(setFiles, () => undefined);
    // What the others in the team changed, when someone comes back to the page.
    const look = () => void (document.hidden || load(true));
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  useEffect(() => {
    const back = () => {
      setOpenId(asked().get('id') ?? undefined);
      const id = asked().get('edit');
      came.current = false;
      setEditing((e) => (id ? (e?.id === id ? e : { id, key: Date.now(), start: undefined }) : undefined));
    };
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);
  useEffect(() => {
    if (openId || editing || left.current === undefined) return;
    scrollTo({ top: left.current, behavior: 'instant' });
    left.current = undefined;
  }, [openId, editing]);

  // What the shop has, by the API; what they look like, as the page was built, or as edited since.
  const items = useMemo(() => {
    const built = new Map(facts.map((f) => [f.id, f]));
    const see = (p: Photo) => (p.photo ? sent[p.photo] : files[p.src ?? '']);
    return (
      now &&
      Object.values(now)
        .flatMap((p): Item[] => {
          const f = built.get(p.id);
          const looks = p.card && (!f || onItsWay({ ...f, ...p })) ? factsOf(p.id, p.card, locale, departments, brands, see) : f;
          return looks ? [{ ...f, ...looks, ...p }] : [];
        })
        // Those not in the shop yet come first: someone is working on them.
        .sort((a, b) => Number(!!b.draft?.new) - Number(!!a.draft?.new))
    );
  }, [now, facts, sent, files]);
  const inView = (x: Item) => inList(x, list) && (department === EVERYWHERE || x.category === department);
  const shown = useMemo(() => (query ? rank(items ?? [], query, locale).map((r) => r.item) : (items ?? []).filter(inView)), [items, query, list, department]);
  const count = (id: ProductList) => items?.filter((x) => inList(x, id)).length ?? 0;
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

  const edit = (id: string, start?: Step) => {
    if (!now![id]?.draft?.new && id !== NEW) remember({ id }, 'replace'), setOpenId(id);
    else if (!openId) left.current = scrollY;
    came.current = true;
    setEditing({ id, key: Date.now(), start });
    remember({ edit: id }, 'push');
    haptic(6);
    scrollTo({ top: 0, behavior: 'instant' });
  };
  /** Takes over what the editor, or going back to an earlier edition, made of a product. */
  const kept = (from: string, { product, piece }: Partial<Opened>) => {
    setNow((all) => {
      const { [from]: _, ...rest } = all!;
      return product ? (product.id === from ? { ...all, [from]: product } : { ...rest, [product.id]: product }) : rest;
    });
    if (piece) setSent((all) => ({ ...all, ...piece.photos }));
    if (!product || !asked().get('edit')) return;
    // A new one has an id once it is kept, and another once it is published.
    if (product.id === from) remember({ edit: from }, 'replace');
    else remember({ edit: null, id: product.id }, 'replace');
  };
  const leave = (id?: string) => {
    if (asked().get('edit') && came.current) return history.back();
    setEditing(undefined);
    setOpenId(id);
    if (id && wide) left.current = undefined;
    remember({ edit: null, id: id ?? null }, 'replace');
    scrollTo({ top: 0, behavior: 'instant' });
  };
  if (editing)
    return (
      <PieceEditor
        key={editing.key}
        id={editing.id === NEW ? undefined : editing.id}
        start={editing.start}
        api={api}
        i18n={i18n}
        brands={brands}
        departments={departments}
        priceNow={now![editing.id]?.price}
        files={files}
        onKept={kept}
        onClose={leave}
        onAnother={() => edit(NEW)}
        failed={failed}
      />
    );

  // Someone opens a product to look at; one that is not in the shop yet opens in the editor.
  const open = items.find((x) => x.id === openId && !x.draft?.new) ?? (wide ? shown.find((x) => !x.draft?.new) : undefined);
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
  const go = (to: { list?: ProductList; in?: string }) => {
    const where = { list, in: department, ...to };
    setList(where.list);
    setDepartment(where.in);
    setWords('');
    setMany(PAGE);
    setOpenId(undefined);
    remember({ list: where.list === productLists[0] ? null : where.list, in: where.in === EVERYWHERE ? null : where.in, id: null }, 'replace');
  };
  const act = async (action: ProductAction) => {
    try {
      const product = await api.setProduct(action);
      // It stays open, also when it has just left the list it was picked from.
      if (openId !== product.id) setOpenId(product.id), remember({ id: product.id }, 'replace');
      setNow((all) => ({ ...all, [product.id]: { ...product, draft: all?.[product.id]?.draft } }));
      return product;
    } catch (e) {
      failed(e);
      if (e instanceof AccountError && e.key === 'products.error.changed') await load(true);
      throw e;
    }
  };

  const after = list === 'check' && !query && open ? (shown.find((x) => facts.findIndex((f) => f.id === x.id) > facts.findIndex((f) => f.id === open.id)) ?? shown.find((x) => x.id !== open.id)) : undefined;
  const detail = open && (
    <AdminProduct
      key={open.id}
      item={open}
      department={labelOf(open.category)}
      others={items.filter((x) => x.category === open.category && x.id !== open.id && !x.hidden && !x.draft?.new).map((x) => x.price)}
      i18n={i18n}
      act={act}
      onBack={wide ? undefined : close}
      onEdit={() => edit(open.id)}
      onRestore={async (edition) => {
        try {
          kept(open.id, await api.setPiece({ do: 'restore', id: open.id, edition }));
        } catch (e) {
          failed(e);
          throw e;
        }
        edit(open.id, 'publish');
      }}
      next={after && { name: after.name, go: () => pick(after.id, false) }}
    />
  );
  if (!wide && detail) return detail;
  const adds = !query && (list === 'all' || list === 'draft');
  const filled = departments.filter((d) => items.some((x) => x.category === d.id));

  return (
    <div class="flex flex-col gap-4 pt-4">
      <ConsoleHead page="products" can={here.can} photos={photos} i18n={i18n}>
        <SearchBar id="product-search" size="compact" label={t('products.search')} placeholder={t('products.searchHint')} clearLabel={t('search.clear')} value={words} onInput={(x) => (setWords(x), setMany(PAGE), setOpenId(undefined))} />
      </ConsoleHead>
      <div class="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <Segments value={query ? ('' as ProductList) : list} label={t('products.lists')} options={productLists.map((id) => ({ id, label: t(`products.list.${id}`), count: count(id) }))} onChange={(id) => go({ list: id })} />
        {filled.length > 1 && (
          <div class="scroll-row flex min-w-0 gap-2 overflow-x-auto" role="group" aria-label={t('products.department')}>
            {[{ id: EVERYWHERE, label: t('products.everywhere') }, ...filled].map((d) => (
              <button key={d.id} type="button" data-ripple aria-pressed={!query && d.id === department} onClick={() => (go({ in: d.id }), haptic(6))} class="state-layer press-morph h-11 shrink-0 rounded-full border border-outline-variant px-4 text-label-l font-medium whitespace-nowrap text-on-surface-variant transition-colors duration-(--duration-effects) aria-pressed:border-on-surface aria-pressed:bg-surface-container-low aria-pressed:text-on-surface">
                {d.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(19rem,23rem)_minmax(0,1fr)] lg:gap-6">
        <div class={`flex min-w-0 flex-col gap-3 ${open ? '' : 'lg:col-span-2'} lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1.5 [scrollbar-color:var(--color-outline-variant)_transparent] [scrollbar-width:thin]`}>
          {list === 'check' && !query && items.some((x) => x.placeholder) && <Checked items={items} i18n={i18n} />}
          {(shown.length > 0 || adds) && (
            <ul class="grid grid-cols-[minmax(0,1fr)] gap-3 sm:max-lg:grid-cols-2" aria-label={query ? t('products.found') : t(`products.list.${list}`)}>
              {adds && <AddCard onAdd={() => edit(NEW)} i18n={i18n} />}
              {shown.slice(0, many).map((x, i) => (
                <ProductCard key={x.id} item={x} open={x.id === open?.id} index={i} i18n={i18n} onOpen={() => (x.draft?.new ? edit(x.id) : (pick(x.id), haptic(6)))} />
              ))}
            </ul>
          )}
          {shown.length === 0 && (
            <EmptyList list={list} query={query} department={department === EVERYWHERE || !count(list) ? undefined : labelOf(department)} i18n={i18n} onAll={() => go(count(list) ? { in: EVERYWHERE } : { list: 'all', in: EVERYWHERE })} onClear={() => setWords('')} />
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

export default function AdminProducts({ locale, ...rest }: Props & { locale: string }) {
  const i18n = createI18n(locale);
  const [door, knock] = useDoor('products', i18n);
  return door.state === 'in' ? <ProductsPage visit={door.visit} i18n={i18n} onLost={() => knock(true)} {...rest} /> : <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
}
