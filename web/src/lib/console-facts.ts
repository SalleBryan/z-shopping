// What the Products and Stock pages are built with about each product: what it
// looks like, its colours and sizes, and the departments and brands to sort
// them by. Its price, stock and place in the shop come from the API.
import { getImage } from 'astro:assets';
import { getAllCategories, getAllProducts, getBrandMap } from '@/lib/catalog';
import type { createI18n } from '@/lib/i18n';
import type { Department } from '@/lib/piece-draft';

export async function getConsoleFacts({ l, locale }: Pick<ReturnType<typeof createI18n>, 'l' | 'locale'>) {
  const [products, brands, categories] = await Promise.all([getAllProducts(), getBrandMap(), getAllCategories()]);
  const facts = await Promise.all(
    products.map(async ({ data: p }) => {
      const department = categories.find((c) => c.id === p.category)!;
      return {
        id: p.id,
        name: l(p.name),
        brandName: brands.get(p.brand)!.name,
        category: p.category,
        subcategory: l(department.subcategories.find((s) => s.id === p.subcategory)!.label),
        keywords: [l(department.label)],
        image: (await getImage({ src: p.images[0]!.src, width: 480, height: 480, fit: 'cover' })).src,
        built: p.edition,
        placeholder: !!p.pricePlaceholder,
        colors: p.colors.map((c) => ({ id: c.id, label: l(c.label), hex: c.hex })),
        sizes: p.sizes,
      };
    }),
  );
  const departments: Department[] = categories.map((c) => ({ id: c.id, label: l(c.label), kinds: c.subcategories.map((s) => ({ id: s.id, label: l(s.label) })) }));
  const makers = [...brands].map(([id, b]) => ({ id, label: b.name })).sort((a, b) => a.label.localeCompare(b.label, locale));
  return { facts, departments, brands: makers };
}
