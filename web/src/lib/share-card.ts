// The picture of a product with its price that people share: what goes where
// on it. Everything is in the picture's own pixels; share-card-draw.ts paints it.
import cardJson from '@/data/share-card.json';
import type { Localized } from '@/lib/i18n';

export interface CardFormat {
  id: string;
  width: number;
  height: number;
  /** What the apps cover with their own buttons. */
  top: number;
  bottom: number;
  side?: boolean;
}
export interface CardLook {
  id: string;
  dark: boolean;
  full?: boolean;
}
export const cardFormats: CardFormat[] = cardJson.formats;
export const cardLooks: CardLook[] = cardJson.looks;
export const cardQuality = cardJson.quality;
export const cardPhotoWidth = cardJson.photo;

/** A photo of a product: large enough for the picture, and small to choose it by. */
export interface CardPhoto {
  src: string;
  thumb: string;
  alt: Localized;
  color?: string;
}
/** What a product brings to its picture (src/pages/share/[id].json.ts). */
export interface CardFacts {
  name: Localized;
  /** Its brand; what it is, when that is the shop itself. */
  kicker: Localized;
  tag?: string;
  colors: string[];
  sizes: string[];
  photos: CardPhoto[];
}

export interface CardWords {
  /** Set beside the emblem. */
  shop: string;
  /** Over the name: the brand, and what is special about the piece. */
  kicker: string;
  name: string;
  price: string;
  /** Which day the price is from. */
  note: string;
  /** Where the shop is on the web. */
  address: string;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export type Face = 'display' | 'sans';
export interface Line {
  text: string;
  x: number;
  /** The baseline. */
  y: number;
  size: number;
  face: Face;
  weight: number;
  /** Between two letters, as a part of the size. */
  spacing: number;
  tone: 'strong' | 'soft' | 'accent';
}
export type Measure = (text: string, style: Pick<Line, 'size' | 'face' | 'weight' | 'spacing'>) => number;

export interface CardLayout {
  photo: Box;
  emblem: Box;
  code: Box;
  lines: Line[];
}

const EDGE = 72;
const GAP = 40;
const EMBLEM = 84;
const CODE = 236;
const NAME = { face: 'display', weight: 600, spacing: 0 } as const;

/** The words of a text on as few lines as they need; a word is never cut. */
export function wrap(text: string, room: number, width: (text: string) => number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && width(longer) <= room) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** A name as large as it can be on so many lines; at its smallest, what is left of it is dropped. */
export function fitName(name: string, room: number, most: number, sizes: { from: number; to: number }, measure: Measure): { size: number; lines: string[] } {
  for (let size = sizes.from; ; size -= 4) {
    const width = (s: string) => measure(s, { ...NAME, size });
    const lines = wrap(name, room, width);
    if (lines.length <= most && lines.every((l) => width(l) <= room)) return { size, lines };
    if (size > sizes.to) continue;
    const kept = lines.slice(0, most);
    let last = kept.at(-1) ?? '';
    while (last && width(`${last}…`) > room) last = last.slice(0, -1).trimEnd();
    return { size, lines: [...kept.slice(0, -1), `${last}…`] };
  }
}

/** One line, made smaller until it fits. */
function shrink(line: Omit<Line, 'x' | 'y'>, room: number, measure: Measure): Omit<Line, 'x' | 'y'> {
  const width = measure(line.text, line);
  return width <= room ? line : { ...line, size: Math.floor((line.size * room) / width) };
}

export function layoutCard(format: CardFormat, look: CardLook, words: CardWords, measure: Measure): CardLayout {
  const { width: W, height: H } = format;
  const top = format.top;
  const end = H - format.bottom;
  const side = !!format.side && !look.full;
  // Beside the photo, the words have the right half; else all of it, but for the code.
  const half = Math.round(W * 0.5);
  const left = side ? half + 52 : EDGE;
  const room = side ? W - left - EDGE : W - 2 * EDGE - CODE - GAP;

  const head = shrink({ text: words.shop, face: 'display', weight: 600, spacing: words.shop.length <= 10 ? 0.22 : 0.1, size: 42, tone: 'accent' }, (side ? room : W - 2 * EDGE) - EMBLEM - 20, measure);
  const kicker = shrink({ text: words.kicker.toUpperCase(), face: 'sans', weight: 500, spacing: 0.18, size: 26, tone: 'soft' }, room, measure);
  const name = fitName(words.name, room, side ? 4 : 2, side ? { from: 80, to: 48 } : { from: 92, to: 56 }, measure);
  const price = shrink({ text: words.price, face: 'display', weight: 600, spacing: 0, size: 88, tone: 'accent' }, room, measure);
  const small = (text: string, weight: number, at = room) => shrink({ text, face: 'sans', weight, spacing: 0, size: 25, tone: 'soft' }, at, measure);

  const lines: Line[] = [{ ...head, x: left + EMBLEM + 20, y: top + EMBLEM / 2 + head.size * 0.34 }];
  const address = small(words.address, 600);
  const code = { x: side ? left : W - EDGE - CODE, y: end - CODE - (side ? 48 : 0), width: CODE, height: CODE };
  // From the bottom up: the small lines, the price, the name, what is over it.
  let y = end - 6;
  if (side) {
    // The day beside the code, the address under both.
    const beside = room - CODE - 28;
    const day = wrap(words.note, beside, (s) => measure(s, small(s, 400, Infinity)));
    lines.push({ ...address, x: left, y });
    day.forEach((s, i) => lines.push({ ...small(s, 400, beside), x: left + CODE + 28, y: code.y + CODE - 8 - (day.length - 1 - i) * 36 }));
    y = code.y - 56;
  } else {
    for (const line of [small(words.note, 400), address]) {
      lines.push({ ...line, x: left, y });
      y -= 36;
    }
    y -= 22;
  }
  lines.push({ ...price, x: left, y });
  y -= price.size * 0.78 + 30;
  for (const text of [...name.lines].reverse()) {
    lines.push({ text, ...NAME, size: name.size, x: left, y, tone: 'strong' });
    y -= name.size * 1.02;
  }
  y -= 12 - name.size * 0.2;
  lines.push({ ...kicker, x: left, y });
  const above = y - kicker.size;

  const emblem = { x: left, y: top, width: EMBLEM, height: EMBLEM };
  if (look.full) return { photo: { x: 0, y: 0, width: W, height: H }, emblem, code, lines };
  if (side) {
    // Not so tall that the sides of the piece are cut off.
    const height = Math.min(end - top, Math.round((half - EDGE) * 1.45));
    return { photo: { x: EDGE, y: Math.round((top + end - height) / 2), width: half - EDGE, height }, emblem, code, lines };
  }
  const from = top + EMBLEM + GAP;
  const height = Math.round(Math.min(above, code.y) - GAP - from);
  const width = Math.min(W - 2 * EDGE, height);
  return { photo: { x: (W - width) / 2, y: from, width, height }, emblem, code, lines };
}

/** The part of a picture that fills a box, taken from its middle. */
export function cover(picture: { width: number; height: number }, box: Pick<Box, 'width' | 'height'>): Box {
  const scale = Math.max(box.width / picture.width, box.height / picture.height);
  const [width, height] = [box.width / scale, box.height / scale];
  return { x: (picture.width - width) / 2, y: (picture.height - height) / 2, width, height };
}

/** What the saved file is called: the piece, and the format it is in. */
export const cardFile = (id: string, format: CardFormat) => `${id}-${format.id}.jpg`;
