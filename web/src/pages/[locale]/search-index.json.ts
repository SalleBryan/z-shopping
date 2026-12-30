import type { APIRoute, GetStaticPaths } from 'astro';
import { getImage } from 'astro:assets';
import { getAvailability, getBrandMap, getCategories, getProducts } from '@/lib/catalog';
import { createI18n } from '@/lib/i18n';
import { isSoldOut } from '@/lib/inventory';
import { otherWords } from '@/lib/search';
import { localeParams } from '@/lib/page';
import type { SearchEntry } from '@/components/islands/SearchView';

export const getStaticPaths = localeParams satisfies GetStaticPaths;

// A small static index per language, loaded once by the search page.
export const GET: APIRoute = async ({ params }) => {
  const { l } = createI18n(String(params.locale));
  const [products, categories, brands, stock] = await Promise.all([getProducts(), getCategories(), getBrandMap(), getAvailability()]);
  const label = (c: string) => l(categories.find((x) => x.id === c)?.label) || c;
  const subLabel = (c: string, s: string) => l(categories.find((x) => x.id === c)?.subcategories.find((x) => x.id === s)?.label) || s;
  const entries: SearchEntry[] = await Promise.all(
    products.map(async ({ data: p }) => {
      const cover = p.images[0]!;
      const image = await getImage({ src: cover.src, width: 480, height: 480, fit: 'cover' });
      const colors = p.colors.map((c) => c.id);
      return {
        id: p.id,
        name: l(p.name),
        brand: p.brand,
        brandName: brands.get(p.brand)!.name,
        category: p.category,
        categoryLabel: label(p.category),
        subcategory: subLabel(p.category, p.subcategory),
        keywords: [...p.colors.map((c) => l(c.label)), ...otherWords(p.category, p.subcategory)],
        price: p.price,
        ...(p.tag ? { tag: p.tag } : {}),
        image: image.src,
        alt: l(cover.alt),
        path: `/products/${p.id}/`,
        sizes: p.sizes,
        colors,
        soldOut: isSoldOut(stock[p.id], colors, p.sizes),
      };
    }),
  );
  return new Response(JSON.stringify(entries), { headers: { 'content-type': 'application/json' } });
};
