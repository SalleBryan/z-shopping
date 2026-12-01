import { useEffect, useMemo, useState } from 'preact/hooks';
import FavoriteButton from './FavoriteButton';
import { SvgIcon } from './SvgIcon';

export interface SearchEntry {
  id: string;
  name: string;
  brand: string;
  category: string;
  subcategory: string;
  price: number;
  tag?: string;
  image: string;
  alt: string;
  href: string;
}

interface Props {
  currency: string;
  locale: string;
  categories: { id: string; label: string }[];
}

function readParams() {
  const p = new URLSearchParams(window.location.search);
  return { q: p.get('q') ?? '', brand: p.get('brand') ?? '', category: p.get('category') ?? '', tag: p.get('tag') ?? '' };
}

export default function SearchView({ currency, locale, categories }: Props) {
  const [entries, setEntries] = useState<SearchEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState({ q: '', brand: '', category: '', tag: '' });

  useEffect(() => {
    setFilters(readParams());
    fetch('/search-index.json')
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

  const brands = useMemo(() => [...new Set((entries ?? []).map((e) => e.brand))].sort(), [entries]);
  const results = useMemo(() => {
    const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean);
    return (entries ?? []).filter((e) => {
      const hay = `${e.name} ${e.brand} ${e.category} ${e.subcategory}`.toLowerCase();
      return (
        words.every((w) => hay.includes(w)) &&
        (!filters.brand || e.brand === filters.brand) &&
        (!filters.category || e.category === filters.category) &&
        (!filters.tag || e.tag === filters.tag)
      );
    });
  }, [entries, filters]);

  const fmt = (n: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  const set = (patch: Partial<typeof filters>) => setFilters((f) => ({ ...f, ...patch }));
  const chip = (active: boolean) =>
    `state-layer press-morph inline-flex h-9 shrink-0 items-center gap-1 px-4 text-label-l font-medium ${
      active ? 'bg-secondary-container text-on-secondary-container' : 'border border-outline-variant text-on-surface-variant'
    }`;

  return (
    <div class="flex flex-col gap-5">
      <form role="search" onSubmit={(e) => e.preventDefault()} class="relative">
        <label for="search-page-input" class="sr-only">
          Search products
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
          placeholder="Search by name or brand"
          maxLength={80}
          class="h-14 w-full rounded-full bg-surface-container-high pr-14 pl-14 text-body-l outline-none placeholder:text-on-surface-variant focus-visible:outline-3 focus-visible:outline-secondary"
        />
        {filters.q && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => set({ q: '' })}
            class="state-layer press-morph absolute top-1/2 right-2 grid size-10 -translate-y-1/2 place-items-center"
          >
            <SvgIcon name="close-rounded" />
          </button>
        )}
      </form>

      <div class="scroll-row flex gap-2 overflow-x-auto" aria-label="Filter by category">
        <button type="button" data-ripple class={chip(!filters.category && !filters.tag)} onClick={() => set({ category: '', tag: '' })}>
          All
        </button>
        <button type="button" data-ripple class={chip(filters.tag === 'New')} aria-pressed={filters.tag === 'New'} onClick={() => set({ tag: filters.tag === 'New' ? '' : 'New' })}>
          New arrivals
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

      {brands.length > 0 && (
        <div class="scroll-row flex gap-2 overflow-x-auto" aria-label="Filter by brand">
          {brands.map((b) => (
            <button
              type="button"
              data-ripple
              key={b}
              aria-pressed={filters.brand === b}
              class={chip(filters.brand === b)}
              onClick={() => set({ brand: filters.brand === b ? '' : b })}
            >
              {b}
            </button>
          ))}
        </div>
      )}

      <p class="text-label-l text-on-surface-variant" aria-live="polite">
        {failed ? 'Search could not load. Try refreshing the page.' : entries === null ? 'Loading products...' : `${results.length} result${results.length === 1 ? '' : 's'}`}
      </p>

      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {results.map((e) => (
          <li key={e.id} class="relative">
            <a href={e.href} class="lift flex flex-col gap-3 rounded-xl bg-surface-container-lowest p-2">
              <img src={e.image} alt={e.alt} width={480} height={480} loading="lazy" data-vt-product={e.id} class="aspect-square w-full rounded-lg-inc object-cover" />
              <span class="flex items-start justify-between gap-2 px-2 pb-2">
                <span class="flex flex-col">
                  <span class="text-label-m tracking-wide text-on-surface-variant uppercase">{e.brand}</span>
                  <span class="text-title-m font-medium">{e.name}</span>
                </span>
                <span class="text-title-m text-primary">{fmt(e.price)}</span>
              </span>
            </a>
            <span class="absolute top-4 right-4">
              <FavoriteButton size="sm" item={{ id: e.id, name: e.name, brand: e.brand, price: e.price, image: e.image, alt: e.alt, href: e.href }} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
