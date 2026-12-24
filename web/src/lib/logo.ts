// The shop's emblem, one drawing (emblem.svg in the shop's folder) for the
// header, the footer, brand marks and the browser tab.
import emblem from '@shop/emblem.svg?raw';

/** An emblem as part of a page. `id` keeps gradient ids unique when it appears twice on a page. */
export function inlineEmblem(svg: string, id: string, className: string): string {
  return svg
    .trim()
    .replace(/<svg [^>]*>/, (tag) => `<svg viewBox="${/viewBox="([^"]+)"/.exec(tag)![1]}" class="${className}" aria-hidden="true" focusable="false">`)
    .replace(/id="([^"]+)"/g, `id="${id}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${id}-$1)`);
}

/** The shop's emblem alone (square). */
export const emblemSvg = (id: string, className = 'size-11') => inlineEmblem(emblem, id, className);

/** The emblem as a file of its own, for the browser tab. */
export const emblemFile = emblem;
