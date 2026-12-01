import { getCollection, getEntry, type CollectionEntry } from 'astro:content';

export type Category = CollectionEntry<'categories'>['data'];
export type Product = CollectionEntry<'products'>;

let checked: Promise<void> | undefined;

/** Fails the build if any product or merchandising pick points at something that does not exist. */
function validate(): Promise<void> {
  checked ??= (async () => {
    const [categories, products, home] = await Promise.all([
      getCollection('categories'),
      getCollection('products'),
      getEntry('merchandising', 'home'),
    ]);
    const problems: string[] = [];
    const byId = new Map(categories.map((c) => [c.id, c.data]));
    for (const { data: p } of products) {
      const category = byId.get(p.category);
      if (!category) problems.push(`${p.id}: unknown category "${p.category}"`);
      else if (!category.subcategories.some((s) => s.id === p.subcategory))
        problems.push(`${p.id}: "${p.subcategory}" is not a subcategory of ${p.category}`);
      const colours = new Set(p.colors.map((c) => c.name));
      for (const img of p.images)
        if (img.color && !colours.has(img.color)) problems.push(`${p.id}: photo colour "${img.color}" is not one of its colours`);
    }
    if (home) {
      const ids = new Set(products.map((p) => p.id));
      for (const id of [home.data.spotlight, ...home.data.editorial])
        if (!ids.has(id)) problems.push(`merchandising: unknown product "${id}"`);
      for (const c of [home.data.heroCategory, home.data.editorialCategory, home.data.showcaseCategory, ...home.data.tiles.map((t) => t.category)])
        if (!byId.has(c)) problems.push(`merchandising: unknown category "${c}"`);
    } else problems.push('merchandising: the "home" entry is missing');
    if (problems.length) throw new Error(`Catalogue data has problems:\n  ${problems.join('\n  ')}`);
  })();
  return checked;
}

export async function getCategories(): Promise<Category[]> {
  await validate();
  return (await getCollection('categories')).map((c) => c.data).sort((a, b) => a.order - b.order);
}

export async function getCategory(id: string): Promise<Category> {
  const category = (await getCategories()).find((c) => c.id === id);
  if (!category) throw new Error(`Unknown category "${id}"`);
  return category;
}

export async function getProducts(filter?: (p: Product) => boolean): Promise<Product[]> {
  await validate();
  const all = await getCollection('products');
  return filter ? all.filter(filter) : all;
}

export async function getHomeMerchandising() {
  await validate();
  return (await getEntry('merchandising', 'home'))!.data;
}

/** Subcategories that currently have products, with counts, in taxonomy order. */
export function stockedSubcategories(category: Category, products: Product[]) {
  return category.subcategories
    .map((s) => ({ ...s, count: products.filter((p) => p.data.subcategory === s.id).length }))
    .filter((s) => s.count > 0);
}
