import { defineCollection } from 'astro:content';
import { file } from 'astro/loaders';
import { z } from 'astro/zod';

// One catalogue file feeds the site and the backend seed script
// (infra/scripts/seed_products.py), so the two never drift apart.
const products = defineCollection({
  loader: file('src/data/products.json'),
  schema: ({ image }) =>
    z.object({
      id: z.string().regex(/^[a-z0-9-]+$/),
      name: z.string(),
      brand: z.string(),
      category: z.enum(['shoes', 'bags', 'clothing']),
      price: z.number().int().positive(),
      description: z.string(),
      colors: z.array(z.object({ name: z.string(), hex: z.string().regex(/^#[0-9a-f]{6}$/i) })).min(1),
      sizes: z.array(z.string()).min(1),
      images: z.array(z.object({ src: image(), alt: z.string().min(1) })).min(1),
      featured: z.boolean().default(false),
      tag: z.string().optional(),
    }),
});

export const collections = { products };
