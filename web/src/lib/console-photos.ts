// The shop's own pictures for the management pages and its About page: the pieces of the sign-in
// showcase for the arches of the masthead, and the home page's main photo.
// Both are picked in the shop's home.json, the photo also in the settings.
import { getImage } from 'astro:assets';
import { getHome, getShowcase } from '@/lib/catalog';

/** As many arches as the masthead has room for. */
const ARCHES = 4;

export async function getConsolePhotos(): Promise<string[]> {
  const shown = (await getShowcase()).slice(0, ARCHES);
  return Promise.all(shown.map(async ({ photo }) => (await getImage({ src: photo.src, width: 240, height: 320, fit: 'cover' })).src));
}

/** For the two windows of its facade, on the About page and beside its settings. */
export async function getWindowPhotos(): Promise<string[]> {
  const shown = (await getShowcase()).slice(0, 2);
  return Promise.all(shown.map(async ({ photo }) => (await getImage({ src: photo.src, width: 320, height: 420, fit: 'cover' })).src));
}

export async function getFrontPhoto(): Promise<string> {
  const { cover } = await getHome();
  return (await getImage({ src: cover.image, width: 640, height: 320, fit: 'cover' })).src;
}
