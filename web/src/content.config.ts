import { defineCollection } from 'astro:content';
import { file } from 'astro/loaders';
import { z } from 'astro/zod';

// All catalogue data lives in src/data/*.json, not in code, so it can later be
// served by the backend and edited by staff. The backend seed script reads the
// same files. Cross-references are checked in src/lib/catalog.ts at build time.
const slug = z.string().regex(/^[a-z0-9-]+$/);

const categories = defineCollection({
  loader: file('src/data/taxonomy.json'),
  schema: z.object({
    id: slug,
    label: z.string(),
    title: z.string(),
    blurb: z.string(),
    icon: z.string(),
    order: z.number().int(),
    subcategories: z.array(z.object({ id: slug, label: z.string() })).min(1),
  }),
});

const products = defineCollection({
  loader: file('src/data/products.json'),
  schema: ({ image }) =>
    z.object({
      id: slug,
      name: z.string(),
      brand: z.string(),
      category: slug,
      subcategory: slug,
      price: z.number().int().positive(),
      description: z.string(),
      colors: z.array(z.object({ name: z.string(), hex: z.string().regex(/^#[0-9a-f]{6}$/i) })).min(1),
      sizes: z.array(z.string()).min(1),
      // `color` ties a photo to one colour, so choosing that colour shows it.
      images: z.array(z.object({ src: image(), alt: z.string().min(1), color: z.string().optional() })).min(1),
      featured: z.boolean().default(false),
      tag: z.string().optional(),
    }),
});

const merchandising = defineCollection({
  loader: file('src/data/merchandising.json'),
  schema: ({ image }) =>
    z.object({
      id: z.literal('home'),
      heroCategory: slug,
      heroEyebrow: z.string(),
      heroImage: image(),
      heroAlt: z.string(),
      tiles: z.array(z.object({ category: slug, image: image(), alt: z.string() })).length(2),
      spotlight: slug,
      featuredTitle: z.string(),
      featuredNote: z.string(),
      editorialTitle: z.string(),
      editorialCategory: slug,
      editorial: z.array(slug).min(1),
      showcaseCategory: slug,
      footerBrands: z.array(z.string()),
    }),
});

export const collections = { categories, products, merchandising };
