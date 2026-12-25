// Paints the picture people share (share-card.ts says what goes where), in the
// shop's own colours, faces and emblem. Only in the browser.
import { encode } from 'uqr';
import digits from '@/assets/fonts/cormorant-garamond-lining-digits.woff2?url&no-inline';
import { emblemFile } from '@/lib/logo';
import { cover, layoutCard, type Box, type CardFormat, type CardLook, type CardWords, type Face, type Line, type Measure } from '@/lib/share-card';

const FACES: Record<Face, string> = { display: '"Card Digits", "Cormorant Garamond Variable", Cambria, Georgia, serif', sans: '"Roboto Flex Variable", system-ui, sans-serif' };
/** The pages ask the display face for digits as tall as capitals, which a canvas cannot: here they are a face of their own. */
let lining: Promise<unknown> | undefined;
const loadDigits = () => (lining ??= new FontFace('Card Digits', `url(${digits})`, { weight: '300 700' }).load().then((face) => document.fonts.add(face)).catch(() => (lining = undefined)));
const font = ({ size, face, weight }: Pick<Line, 'size' | 'face' | 'weight'>) => `${weight} ${size}px ${FACES[face]}`;

/** The theme's colours as they are on a light or a dark page, whichever this one is. */
function shades(dark: boolean) {
  const probe = document.createElement('i');
  probe.style.colorScheme = dark ? 'dark' : 'light';
  document.body.append(probe);
  const read = (name: string) => {
    probe.style.color = `var(${name})`;
    return getComputedStyle(probe).color;
  };
  const all = dark
    ? { ground: [read('--panel-1'), read('--panel-2'), read('--panel-3')], glow: read('--panel-chart-1'), strong: read('--on-night'), soft: read('--on-night'), accent: read('--panel-chart-1') }
    : { ground: [read('--md-surface'), read('--md-surface'), read('--brand-sand')], glow: read('--brand-sand'), strong: read('--md-on-surface'), soft: read('--md-on-surface-variant'), accent: read('--brand') };
  probe.remove();
  return all;
}
type Shades = ReturnType<typeof shades>;

async function picture(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

/** The emblem as a picture. A drawing seen as one reaches neither the page's faces nor other files, so a photo is put inside it and letters are given apart. */
async function emblem(size: number): Promise<{ image: HTMLImageElement; letters?: { text: string; x: number; y: number; size: number; colors: string[] } }> {
  const svg = new DOMParser().parseFromString(emblemFile, 'image/svg+xml');
  const root = svg.documentElement;
  root.setAttribute('width', String(size));
  root.setAttribute('height', String(size));
  for (const part of svg.querySelectorAll('image')) {
    const file = await fetch(part.getAttribute('href')!).then((r) => r.blob());
    part.setAttribute('href', await new Promise<string>((done) => Object.assign(new FileReader(), { onload(this: FileReader) { done(String(this.result)); } }).readAsDataURL(file)));
  }
  const text = svg.querySelector('text');
  const at = (name: string) => Number(text?.getAttribute(name));
  const letters = text ? { text: text.textContent ?? '', x: at('x'), y: at('y'), size: at('font-size'), colors: [...svg.querySelectorAll('#metal stop')].map((s) => s.getAttribute('stop-color')!) } : undefined;
  text?.remove();
  return { image: await picture(`data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`), ...(letters ? { letters } : {}) };
}

/** An arch, as the shop frames its pieces. */
function arch(c: CanvasRenderingContext2D, { x, y, width, height }: Box) {
  c.beginPath();
  c.roundRect(x, y, width, height, [Math.min(width, height) / 2, Math.min(width, height) / 2, 28, 28]);
}

function ground(c: CanvasRenderingContext2D, { width, height }: CardFormat, s: Shades) {
  const down = c.createLinearGradient(0, 0, width * 0.35, height);
  s.ground.forEach((color, i) => down.addColorStop([0, 0.55, 1][i]!, color));
  c.fillStyle = down;
  c.fillRect(0, 0, width, height);
  const glow = c.createRadialGradient(width, 0, 0, width, 0, width * 1.1);
  glow.addColorStop(0, s.glow);
  glow.addColorStop(1, 'transparent');
  c.globalAlpha = 0.28;
  c.fillStyle = glow;
  c.fillRect(0, 0, width, height);
  c.globalAlpha = 1;
}

/** Darker where words stand on the photo, so they are read on any. */
function shade(c: CanvasRenderingContext2D, { width, height }: CardFormat, from: number, color: string) {
  for (const [start, end, strength] of [[0, height * 0.24, 0.7], [height, from - 220, 0.94]] as const) {
    const veil = c.createLinearGradient(0, start, 0, end);
    veil.addColorStop(0, color);
    if (start) veil.addColorStop(0.62, color);
    veil.addColorStop(1, 'transparent');
    c.globalAlpha = strength;
    c.fillStyle = veil;
    c.fillRect(0, Math.min(start, end), width, Math.abs(end - start));
  }
  c.globalAlpha = 1;
}

/** Dark on light whatever the look, which cameras need. */
function code(c: CanvasRenderingContext2D, link: string, { x, y, width }: Box) {
  c.fillStyle = '#ffffff';
  c.beginPath();
  c.roundRect(x, y, width, width, 26);
  c.fill();
  const { data, size } = encode(link, { border: 0 });
  const edge = 18;
  const unit = (width - 2 * edge) / size;
  c.fillStyle = '#14110e';
  c.beginPath();
  // Whole pixels, so no light line shows between two dots.
  const at = (n: number) => Math.round(edge + n * unit);
  data.forEach((row, j) => row.forEach((on, i) => on && c.rect(x + at(i), y + at(j), at(i + 1) - at(i), at(j + 1) - at(j))));
  c.fill();
}

/** What can be set apart by hand, since not every browser spaces letters on a canvas. */
function write(c: CanvasRenderingContext2D, line: Line, color: string) {
  c.font = font(line);
  c.fillStyle = color;
  if (!line.spacing) return c.fillText(line.text, line.x, line.y);
  let { x } = line;
  for (const letter of line.text) {
    c.fillText(letter, x, line.y);
    x += c.measureText(letter).width + line.size * line.spacing;
  }
}

export interface Card {
  format: CardFormat;
  look: CardLook;
  words: CardWords;
  photo: string;
  link: string;
}

/** Paints a card, whole or not at all: the canvas changes only once everything on it has loaded. */
export async function drawCard(canvas: HTMLCanvasElement, { format, look, words, photo, link }: Card, still: () => boolean): Promise<boolean> {
  const all = Object.values(words).join('');
  const [image, mark] = await Promise.all([
    picture(photo),
    emblem(168),
    loadDigits(),
    ...(['display', 'sans'] as const).flatMap((face) => [400, 500, 600].map((weight) => document.fonts.load(font({ face, weight, size: 40 }), all).catch(() => undefined))),
  ]);
  if (!still()) return false;
  canvas.width = format.width;
  canvas.height = format.height;
  const c = canvas.getContext('2d')!;
  const measure: Measure = (text, style) => {
    c.font = font(style);
    return style.spacing ? [...text].reduce((sum, l) => sum + c.measureText(l).width + style.size * style.spacing, -style.size * style.spacing) : c.measureText(text).width;
  };
  const s = shades(look.dark);
  const layout = layoutCard(format, look, words, measure);
  const box = layout.photo;
  const part = cover({ width: image.naturalWidth, height: image.naturalHeight }, box);
  const paint = () => c.drawImage(image, part.x, part.y, part.width, part.height, box.x, box.y, box.width, box.height);
  if (look.full) {
    paint();
    shade(c, format, Math.min(...layout.lines.slice(1).map((l) => l.y)), s.ground[0]!);
  } else {
    ground(c, format, s);
    c.save();
    arch(c, box);
    c.clip();
    paint();
    c.restore();
    // A thin gilt line around it.
    arch(c, { x: box.x - 14, y: box.y - 14, width: box.width + 28, height: box.height + 28 });
    c.strokeStyle = s.accent;
    c.lineWidth = 2;
    c.stroke();
  }
  const { emblem: e } = layout;
  c.drawImage(mark.image, e.x, e.y, e.width, e.height);
  if (mark.letters) {
    const { text, x, y, size, colors } = mark.letters;
    const scale = e.width / 100;
    const metal = c.createLinearGradient(e.x + e.width * 0.2, e.y + e.height * 0.2, e.x + e.width * 0.8, e.y + e.height * 0.8);
    colors.forEach((color, i) => metal.addColorStop(i / Math.max(1, colors.length - 1), color));
    c.textAlign = 'center';
    c.font = font({ face: 'display', weight: 600, size: size * scale });
    c.fillStyle = metal;
    c.fillText(text, e.x + x * scale, e.y + y * scale);
    c.textAlign = 'left';
  }
  for (const line of layout.lines) write(c, line, s[line.tone]);
  code(c, link, layout.code);
  return true;
}
