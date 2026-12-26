import { defineCollection } from 'astro:content';
import { file } from 'astro/loaders';
import { z } from 'astro/zod';
import { parseHome, parseProducts } from '../products.mjs';
import { SHOP_DIR } from '../shop.mjs';

// All catalogue data lives in JSON, not in code, so it can later be served by
// the backend and edited by staff: the shop's own in src/shops/<shop>/, what
// every shop shares in src/data/. The backend seed script reads the same files. Cross-references and translations are checked in src/lib/catalog.ts.
const slug = z.string().regex(/^[a-z0-9-]+$/);
/** Same text in every language, or one entry per language the shop offers. */
const localized = z.union([z.string().min(1), z.record(z.string(), z.string().min(1))]);

const categories = defineCollection({
  loader: file('src/data/taxonomy.json'),
  schema: z.object({
    id: slug,
    label: localized,
    title: localized,
    blurb: localized,
    icon: z.string(),
    order: z.number().int(),
    subcategories: z.array(z.object({ id: slug, label: localized })).min(1),
  }),
});

const brands = defineCollection({
  loader: file(`${SHOP_DIR}/brands.json`),
  schema: z.object({
    id: slug,
    name: z.string(),
    categories: z.array(slug).min(1),
    // The brand's own logo: from an Iconify set ("simple-icons:nike"), an official
    // file in the shop's public/brands/, or the house emblem. A monogram only stands in
    // until the brand's logo file is added.
    mark: z.union([
      z.object({ icon: z.string().regex(/^[a-z0-9-]+:[a-z0-9-]+$/) }),
      // fill: a square logo on its own colour that covers the whole badge.
      z.object({ image: z.string().regex(/^\/brands\/[a-z0-9-]+\.(svg|png|webp)$/), fill: z.boolean().optional() }),
      z.object({ emblem: z.literal(true) }),
      z.object({ monogram: z.string().min(1).max(3) }),
    ]),
    tone: z.string().regex(/^#[0-9a-f]{6}$/i),
    house: z.boolean().default(false),
  }),
});

const products = defineCollection({
  // With what the staff added and edited since (products.mjs).
  loader: file(`${SHOP_DIR}/products.json`, { parser: parseProducts }),
  schema: ({ image }) =>
    z.object({
      id: slug,
      name: localized,
      brand: slug,
      category: slug,
      subcategory: slug,
      price: z.number().int().positive(),
      // True while the price is a stand-in waiting for the shop to confirm it.
      pricePlaceholder: z.boolean().default(false),
      // Taken off sale. Staff do it on the Products page (src/lib/catalog.ts); not written in the file.
      hidden: z.boolean().default(false),
      // How many times staff published its texts and photos; 0 while it is as the file says.
      edition: z.number().int().nonnegative().default(0),
      description: localized,
      colors: z.array(z.object({ id: slug, label: localized, hex: z.string().regex(/^#[0-9a-f]{6}$/i) })).min(1),
      // Size ids: letters and numbers show as they are; word sizes are translated (size.<id>).
      sizes: z.array(z.string().regex(/^[A-Za-z0-9-]+$/)).min(1),
      // `color` ties a photo to one colour id, so choosing that colour shows it.
      images: z.array(z.object({ src: image(), alt: localized, color: slug.optional() })).min(1),
      tag: slug.optional(),
      // Whole millimetres, by size and measurement (src/data/measures.json).
      measures: z.record(z.string(), z.record(z.string(), z.number().int().positive())).optional(),
    }),
});

// Opening stock, loaded into the Stock table once; the API counts from there.
const availability = defineCollection({
  loader: file(`${SHOP_DIR}/availability.json`),
  schema: z.object({
    id: slug,
    variants: z.array(z.object({ color: slug, size: z.string(), quantity: z.number().int().nonnegative() })),
  }),
});

// The home page, with what the shop changed on it since. src/lib/home.ts says what each part is.
const pieces = z.array(slug);
const home = defineCollection({
  loader: file(`${SHOP_DIR}/home.json`, { parser: parseHome }),
  schema: ({ image }) =>
    z.object({
      id: z.literal('home'),
      sections: z.array(z.enum(['departments', 'featured', 'brands', 'editorial', 'showcase'])).min(1),
      cover: z.object({ category: slug, eyebrow: localized, title: localized.optional(), text: localized.optional(), image: image(), focus: z.enum(['top', 'center', 'bottom']), alt: localized.optional() }),
      tiles: z.array(z.object({ category: slug, image: image(), alt: localized.optional() })).length(2),
      spotlight: slug.optional(),
      featured: z.object({ title: localized, note: localized.optional(), pieces }),
      editorial: z.object({ title: localized, category: slug, pieces }),
      showcase: slug,
      footerBrands: z.array(slug),
      // Products shown in the sign-in showcase, each with the photo to use (index into its images); the first ones when none is picked.
      authShowcase: z.array(z.object({ product: slug, image: z.number().int().nonnegative().default(0) })),
    }),
});

export const collections = { categories, brands, products, availability, home };
