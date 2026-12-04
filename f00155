// The returning shopper's cart for dev personas, built from real catalogue
// items so prices and photos match. Served at /__dev/cart.json on the dev
// server only (astro.config.mjs injects it).
import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import { getBrandMap, getProducts } from '@/lib/catalog';

const CART_IDS = ['tipped-johnny-collar-polo', 'jordan-11-cool-grey'];

export const GET: APIRoute = async () => {
  const [products, brands] = await Promise.all([getProducts(), getBrandMap()]);
  const cart = await Promise.all(
    CART_IDS.map((id) => products.find((p) => p.id === id))
      .filter((p) => p !== undefined)
      .map(async ({ id, data }) => ({
        id,
        name: data.name,
        // The name, as the product page puts it in the cart.
        brand: brands.get(data.brand)?.name ?? data.brand,
        color: data.colors[0]!.id,
        colorLabel: data.colors[0]!.label,
        size: data.sizes.includes('M') ? 'M' : data.sizes.includes('44') ? '44' : data.sizes[0]!,
        quantity: 1,
        unitPrice: data.price,
        image: (await getImage({ src: data.images[0]!.src, width: 480, height: 480, fit: 'cover' })).src,
        path: `/products/${id}/`,
      })),
  );
  return new Response(JSON.stringify(cart), { headers: { 'content-type': 'application/json' } });
};
