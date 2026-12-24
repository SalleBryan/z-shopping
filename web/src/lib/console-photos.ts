// The shop's own pictures for the management pages: the pieces of the sign-in
// showcase for the arches of the masthead, and the home page's main photo.
// Both are picked in the shop's merchandising.json.
import { getImage } from 'astro:assets';
import { getHomeMerchandising, getAllProducts } from '@/lib/catalog';

/** As many arches as the masthead has room for. */
const ARCHES = 4;

export async function getConsolePhotos(): Promise<string[]> {
  const [home, products] = await Promise.all([getHomeMerchandising(), getAllProducts()]);
  const chosen = home.authShowcase.slice(0, ARCHES);
  return Promise.all(
    chosen.map(async ({ product, image }) => {
      const { images } = products.find((p) => p.id === product)!.data;
      return (await getImage({ src: (images[image] ?? images[0]!).src, width: 240, height: 320, fit: 'cover' })).src;
    }),
  );
}

export async function getFrontPhoto(): Promise<string> {
  const { heroImage } = await getHomeMerchandising();
  return (await getImage({ src: heroImage, width: 640, height: 320, fit: 'cover' })).src;
}
