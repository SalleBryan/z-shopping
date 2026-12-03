import { defineCollection } from 'astro:content';
import { file } from 'astro/loaders';
import { z } from 'astro/zod';

// All catalogue data lives in src/data/*.json, not in code, so it can later be
// served by the backend and edited by staff. The backend seed script reads the
// same files. Cross-references and translations are checked in src/lib/catalog.ts.
const slug = z.string().regex(/^[a-z0-9-]+$/);
/** Same text in every language, or one entry per language in src/data/locales.json. */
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
  loader: file('src/data/brands.json'),
  schema: z.object({
    id: slug,
    name: z.string(),
    categories: z.array(slug).min(1),
    // A logo from an Iconify set ("simple-icons:nike") or letters drawn in our type.
    mark: z.union([z.object({ icon: z.string().regex(/^[a-z0-9-]+:[a-z0-9-]+$/) }), z.object({ monogram: z.string().min(1).max(3) })]),
    tone: z.string().regex(/^#[0-9a-f]{6}$/i),
    shape: z.enum(['cookie', 'clover', 'burst', 'squircle', 'arch']),
    house: z.boolean().default(false),
  }),
});

const products = defineCollection({
  loader: file('src/data/products.json'),
  schema: ({ image }) =>
    z.object({
      id: slug,
      name: localized,
      brand: slug,
      category: slug,
      subcategory: slug,
      price: z.number().int().positive(),
      description: localized,
      colors: z.array(z.object({ id: slug, label: localized, hex: z.string().regex(/^#[0-9a-f]{6}$/i) })).min(1),
      // Size ids: letters and numbers show as they are; word sizes are translated (size.<id>).
      sizes: z.array(z.string().regex(/^[A-Za-z0-9-]+$/)).min(1),
      // `color` ties a photo to one colour id, so choosing that colour shows it.
      images: z.array(z.object({ src: image(), alt: localized, color: slug.optional() })).min(1),
      featured: z.boolean().default(false),
      tag: slug.optional(),
    }),
});

// Build-time stock snapshot; the inventory service will publish the same shape.
const availability = defineCollection({
  loader: file('src/data/availability.json'),
  schema: z.object({
    id: slug,
    variants: z.array(z.object({ color: slug, size: z.string(), quantity: z.number().int().nonnegative() })),
  }),
});

const merchandising = defineCollection({
  loader: file('src/data/merchandising.json'),
  schema: ({ image }) =>
    z.object({
      id: z.literal('home'),
      heroCategory: slug,
      heroEyebrow: localized,
      heroImage: image(),
      heroAlt: localized,
      tiles: z.array(z.object({ category: slug, image: image(), alt: localized })).length(2),
      spotlight: slug,
      featuredTitle: localized,
      featuredNote: localized,
      editorialTitle: localized,
      editorialCategory: slug,
      editorial: z.array(slug).min(1),
      showcaseCategory: slug,
      footerBrands: z.array(slug),
      // Products shown in the sign-in showcase, each with the photo to use (index into its images).
      authShowcase: z.array(z.object({ product: slug, image: z.number().int().nonnegative().default(0) })).min(1),
    }),
});

export const collections = { categories, brands, products, availability, merchandising };
