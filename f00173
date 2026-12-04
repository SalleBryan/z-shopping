// The Z-Shopping logo, after the mark the owner supplied: gold corner brackets
// and a double gold octagon on a night ground, around a cream serif Z with a
// gold bevel. One source for the header, footer and the standalone files in
// public/ (logo.svg, favicon.svg).

const FRAME =
  // Corner brackets hugging the octagon's corners
  '<path d="M8.5 27V8.5H27M73 8.5h18.5V27M91.5 73v18.5H73M27 91.5H8.5V73" fill="none" stroke="url(#ID-gold)" stroke-width="1.8" stroke-linecap="square"/>' +
  // Outer octagon, filled with the night ground the cream Z sits on
  '<path d="M34 10h32l24 24v32L66 90H34L10 66V34Z" fill="#16110c" stroke="url(#ID-gold)" stroke-width="1.8" stroke-linejoin="miter"/>' +
  // Inner octagon
  '<path d="M36.5 15h27L85 36.5v27L63.5 85h-27L15 63.5v-27Z" fill="none" stroke="url(#ID-gold)" stroke-width="1.1"/>';

// A calligraphic Z: a wavy top bar ending in a curled teardrop at the left, a
// heavy diagonal that bows as it falls, and a swooping bottom bar that sweeps
// out to the left and flicks up at the right.
const Z_PATH =
  'M37 31.5C43 27.5 51 29.5 57 30.5C62 31.3 66 30.6 69 28.5L71.5 30.5C64 41 55 52 47.5 63C45.5 66 44 68.5 43 70.5C50 69 57 71.5 63 71.8C66.5 72 69 70 70.6 66.2L72.6 66.8C72 72 70.5 75.5 68 77.2C61 79.5 53 76.5 45 76.2C39 76 34 77 29.5 79L28.6 77C36 66 46 52 56 35.2C51 34.4 46 33.6 42 34.4C38.6 35 36.8 37.4 36.6 40.6C36.4 43.4 33.6 44.4 32 42.8C30.2 41 31 37 33.6 34.4C34.6 33.2 35.8 32.2 37 31.5Z';

const Z =
  // Gold bevel: the same letter set down and to the right, so the cream face reads as raised
  `<path d="${Z_PATH}" transform="translate(2.6 2.4)" fill="url(#ID-gold)"/>` +
  // Cream face
  `<path d="${Z_PATH}" fill="url(#ID-z)"/>`;

const DEFS =
  '<defs>' +
  '<linearGradient id="ID-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e2c79c"/><stop offset=".5" stop-color="#c3a06c"/><stop offset="1" stop-color="#9c7a4c"/></linearGradient>' +
  '<linearGradient id="ID-z" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbf6ee"/><stop offset="1" stop-color="#eadfcd"/></linearGradient>' +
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
