// The shop's emblem, one drawing (emblem.svg in the shop's folder) for the
// header, the footer, brand marks and the browser tab.
import emblem from '@shop/emblem.svg?raw';

/** The emblem alone (square). `id` keeps gradient ids unique when it appears twice on a page. */
export function emblemSvg(id: string, className = 'size-11'): string {
  return emblem
    .trim()
    .replace(/<svg [^>]*>/, (tag) => `<svg viewBox="${/viewBox="([^"]+)"/.exec(tag)![1]}" class="${className}" aria-hidden="true" focusable="false">`)
    .replace(/id="([^"]+)"/g, `id="${id}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${id}-$1)`);
}

/** The emblem as a file of its own, for the browser tab. */
export const emblemFile = emblem;
