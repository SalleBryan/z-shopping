import { useEffect, useMemo, useState } from 'preact/hooks';
import { createI18n } from '@/lib/i18n';
import FavoriteButton from './FavoriteButton';
import { SvgIcon } from './SvgIcon';

export interface SearchEntry {
  id: string;
  name: string;
  brand: string;
  brandName: string;
  category: string;
  subcategory: string;
  price: number;
  tag?: string;
  image: string;
  alt: string;
  path: string;
  sizes: string[];
  colors: string[];
  soldOut: boolean;
}

interface Props {
  locale: string;
  categories: { id: string; label: string }[];
  /** Brand marks are built to SVG on the server. */
  brands: { id: string; name: string; svg: string }[];
}

type Filters = { q: string; brand: string; category: string; tag: string };

function readParams(): Filters {
  const p = new URLSearchParams(window.location.search);
  return { q: p.get('q') ?? '', brand: p.get('brand') ?? '', category: p.get('category') ?? '', tag: p.get('tag') ?? '' };
}

export default function SearchView({ locale, categories, brands }: Props) {
  const { t, price, href } = createI18n(locale);
  const [entries, setEntries] = useState<SearchEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState<Filters>({ q: '', brand: '', category: '', tag: '' });

  useEffect(() => {
    setFilters(readParams());
    fetch(href('/search-index.json'))
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((data: SearchEntry[]) => setEntries(data))
      .catch(() => setFailed(true));
  }, []);

  // Keep the address bar in step so results can be shared or bookmarked.
  useEffect(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v) p.set(k, v);
    const qs = p.toString();
    window.history.replaceState(null, '', qs ? `?${qs}` : window.location.pathname);
  }, [filters]);

  const present = useMemo(() => new Set((entries ?? []).map((e) => e.brand)), [entries]);
  const results = useMemo(() => {
    const words = filters.q.toLocaleLowerCase(locale).split(/\s+/).filter(Boolean);
    return (entries ?? []).filter((e) => {
      const hay = `${e.name} ${e.brandName} ${e.category} ${e.subcategory}`.toLocaleLowerCase(locale);
      return (
        words.every((w) => hay.includes(w)) &&
        (!filters.brand || e.brand === filters.brand) &&
        (!filters.category || e.category === filters.category) &&
        (!filters.tag || e.tag === filters.tag)
      );
    });
  }, [entries, filters]);

  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const chip = (active: boolean) =>
    `state-layer press-morph inline-flex h-10 shrink-0 items-center gap-2 px-4 text-label-l font-medium whitespace-nowrap ${
      active ? 'bg-secondary-container text-on-secondary-container' : 'border border-outline-variant text-on-surface-variant'
    }`;

  return (
    <div class="flex flex-col gap-5">
      <form role="search" onSubmit={(e) => e.preventDefault()} class="relative">
        <label for="search-page-input" class="sr-only">
          {t('search.label')}
        </label>
        <span class="pointer-events-none absolute top-1/2 left-5 -translate-y-1/2 text-on-surface-variant">
          <SvgIcon name="search-rounded" />
        </span>
        <input
          id="search-page-input"
          type="search"
          autoFocus
          value={filters.q}
          onInput={(e) => set({ q: (e.target as HTMLInputElement).value })}
          placeholder={t('search.placeholder')}
          maxLength={80}
          class="h-14 w-full rounded-full bg-surface-container-high pr-14 pl-14 text-body-l outline-none placeholder:text-on-surface-variant focus-visible:outline-3 focus-visible:outline-secondary"
        />
        {filters.q && (
          <button
            type="button"
            aria-label={t('search.clear')}
            onClick={() => set({ q: '' })}
            class="state-layer press-morph absolute top-1/2 right-2 grid size-10 -translate-y-1/2 place-items-center"
          >
            <SvgIcon name="close-rounded" />
          </button>
        )}
      </form>

      <div class="scroll-row flex gap-2 overflow-x-auto" role="group" aria-label={t('search.filterCategory')}>
        <button type="button" data-ripple class={chip(!filters.category && !filters.tag)} onClick={() => set({ category: '', tag: '' })}>
          {t('common.all')}
        </button>
        <button type="button" data-ripple class={chip(filters.tag === 'new')} aria-pressed={filters.tag === 'new'} onClick={() => set({ tag: filters.tag === 'new' ? '' : 'new' })}>
          {t('nav.new')}
        </button>
        {categories.map((c) => (
          <button
            type="button"
            data-ripple
            key={c.id}
            aria-pressed={filters.category === c.id}
            class={chip(filters.category === c.id)}
            onClick={() => set({ category: filters.category === c.id ? '' : c.id })}
          >
            {c.label}
          </button>
        ))}
      </div>

      {present.size > 0 && (
        <div class="scroll-row flex gap-2 overflow-x-auto" role="group" aria-label={t('catalog.filterBrand')}>
          {brands
            .filter((b) => present.has(b.id))
            .map((b) => (
              <button
                type="button"
                data-ripple
                key={b.id}
                aria-pressed={filters.brand === b.id}
                class={`${chip(filters.brand === b.id)} pl-1.5`}
                onClick={() => set({ brand: filters.brand === b.id ? '' : b.id })}
              >
                <span class="contents" dangerouslySetInnerHTML={{ __html: b.svg }} />
                {b.name}
              </button>
            ))}
        </div>
      )}

      <p class="text-label-l text-on-surface-variant" aria-live="polite">
        {failed ? t('search.failed') : entries === null ? t('common.loading') : t('search.results', { count: results.length })}
      </p>

      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {results.map((e) => {
          const mark = brands.find((b) => b.id === e.brand);
          return (
            <li key={e.id} class="relative">
              <a href={href(e.path)} class="lift flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-2">
                <span class="relative block">
                  <img
                    src={e.image}
                    alt={e.alt}
                    width={480}
                    height={480}
                    loading="lazy"
                    data-vt-product={e.id}
                    class={`aspect-square w-full rounded-lg-inc object-cover ${e.soldOut ? 'opacity-60 grayscale' : ''}`}
                  />
                  {e.soldOut ? (
                    <span class="absolute top-3 left-3 rounded-full bg-inverse-surface px-3 py-1 text-label-m font-medium text-inverse-on-surface">{t('product.soldOut')}</span>
                  ) : (
                    e.tag && <span class="absolute top-3 left-3 rounded-full bg-surface-container-lowest px-3 py-1 text-label-m font-medium">{t(`tag.${e.tag}`)}</span>
                  )}
                </span>
                <span class="flex items-start justify-between gap-2 px-2 pb-2">
                  <span class="flex min-w-0 flex-col gap-1">
                    <span class="inline-flex items-center gap-2 text-label-m tracking-wide text-on-surface-variant uppercase">
                      {mark && <span class="contents" dangerouslySetInnerHTML={{ __html: mark.svg }} />}
                      {e.brandName}
                    </span>
                    <span class="text-title-m font-medium">{e.name}</span>
                  </span>
                  <span class={`text-title-m ${e.soldOut ? 'text-on-surface-variant line-through' : 'text-primary'}`}>{price(e.price)}</span>
                </span>
              </a>
              <span class="absolute top-4 right-4">
                <FavoriteButton
                  size="sm"
                  locale={locale}
                  item={{ id: e.id, name: e.name, brand: e.brandName, price: e.price, image: e.image, alt: e.alt, path: e.path }}
                />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
