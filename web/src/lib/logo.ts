// The Z-Shopping logo: a double octagon with corner brackets around a
// calligraphic Z, in the brand's brown-to-tan gradient. One source for the
// header, footer and the standalone files in public/ (logo.svg, favicon.svg).

const FRAME =
  // Corner brackets
  '<path d="M3 17V3h14M83 3h14v14M97 83v14H83M17 97H3V83" fill="none" stroke="url(#ID-gold)" stroke-width="3.2" stroke-linecap="square"/>' +
  // Outer and inner octagons
  '<path d="M33.5 8h33L92 33.5v33L66.5 92h-33L8 66.5v-33Z" fill="none" stroke="url(#ID-gold)" stroke-width="2.6" stroke-linejoin="miter"/>' +
  '<path d="M36 14h28l22 22v28L64 86H36L14 64V36Z" fill="none" stroke="url(#ID-gold)" stroke-width="1.3"/>';

const Z =
  // Shadow side, offset to give the letter its engraved depth
  '<path d="M64 31.5 72.5 30 42.5 74 34 75.5Z" fill="#6b5338" opacity=".55"/>' +
  // Top hairline with a lifted curl
  '<path d="M30 37c2-7 10-8.6 18-7.1 7 1.4 13 1 21-2.6l.6 2.6c-8.6 3.9-14.6 4.2-21.6 2.8-6.9-1.4-13.4-.6-15.7 4.9Z" fill="url(#ID-z)"/>' +
  // Thick diagonal stroke
  '<path d="M61.5 30.2 70 28.6 40 72.6 31.4 74Z" fill="url(#ID-z)"/>' +
  // Bottom bar ending in a swash
  '<path d="M31.4 74c9-3.6 19-3.1 27-2.1 5 .7 9-.6 12-5.6l1.6 1c-2.6 7.6-8 9.6-14 9.1-8.6-.8-17.6-2-26.6-.5Z" fill="url(#ID-z)"/>';

const DEFS =
  '<defs>' +
  '<linearGradient id="ID-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9bf97"/><stop offset=".55" stop-color="#a88a64"/><stop offset="1" stop-color="#8f7456"/></linearGradient>' +
  '<linearGradient id="ID-z" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cdb08a"/><stop offset="1" stop-color="#8f7456"/></linearGradient>' +
  '</defs>';

/** The emblem alone (square). `id` keeps gradient ids unique when it appears twice on a page. */
export function emblemSvg(id: string, className = 'size-11'): string {
  const body = (DEFS + FRAME + Z).replaceAll('ID', id);
  return `<svg viewBox="0 0 100 100" class="${className}" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** Standalone files: the emblem, and the emblem with the serif wordmark. */
export function standaloneEmblem(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${(DEFS + FRAME + Z).replaceAll('ID', 'z')}</svg>\n`;
}

export function standaloneLogo(wordmark = '#8f7456'): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 100" role="img" aria-label="Z-Shopping">` +
    (DEFS + FRAME + Z).replaceAll('ID', 'z') +
    `<text x="122" y="68" font-family="Cambria, Cochin, Georgia, 'Times New Roman', serif" font-size="50" letter-spacing="5" fill="${wordmark}">SHOPPING</text>` +
    `</svg>\n`
  );
}
