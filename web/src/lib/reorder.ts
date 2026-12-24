// What the order page needs to show each ordered piece well and put it back
// in the bag: brand name, today's price, colour names, a photo per colour and
// the stock snapshot. Orders are only known in the browser, so the page
// passes these for every product.
import { getImage } from 'astro:assets';
import { getAvailability, getBrandMap, getAllProducts } from '@/lib/catalog';
import type { Localized } from '@/lib/i18n';
import type { Availability } from '@/lib/inventory';

export interface ReorderFacts {
  brand: string;
  /** Today's price, whole base-currency units. */
  price: number;
  path: string;
  colors: Record<string, Localized>;
  sizes: string[];
  /** Square photo, about 480px, for the order line. */
  image: string;
  /** Photo per colour id, for colours that have their own photo. */
  colorImages: Record<string, string>;
  availability?: Availability;
}

let cache: Promise<Record<string, ReorderFacts>> | undefined;

export function getReorderFacts(): Promise<Record<string, ReorderFacts>> {
  cache ??= (async () => {
    const [products, brands, stock] = await Promise.all([getAllProducts(), getBrandMap(), getAvailability()]);
    const square = async (src: ImageMetadata) => (await getImage({ src, width: 480, height: 480, fit: 'cover' })).src;
    const out: Record<string, ReorderFacts> = {};
    for (const { id, data } of products) {
      const colorImages: Record<string, string> = {};
      for (const c of data.colors) {
        const photo = data.images.find((img) => img.color === c.id);
        if (photo) colorImages[c.id] = await square(photo.src);
      }
      out[id] = {
        brand: brands.get(data.brand)?.name ?? '',
        price: data.price,
        path: `/products/${id}/`,
        colors: Object.fromEntries(data.colors.map((c) => [c.id, c.label])),
        sizes: data.sizes,
        image: await square(data.images[0]!.src),
        colorImages,
        ...(stock[id] ? { availability: stock[id] } : {}),
      };
    }
    return out;
  })();
  return cache;
}
