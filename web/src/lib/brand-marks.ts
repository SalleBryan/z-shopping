// Brand marks: each brand's logo (or monogram) on its own Material 3 Expressive
// shape and tone, all from src/data/brands.json. Built to SVG at build time so
// no icon set ships to the browser; islands receive the finished markup.
import simpleIcons from '@iconify-json/simple-icons/icons.json';
import type { Brand } from '@/lib/catalog';

type IconSet = { icons: Record<string, { body: string; width?: number; height?: number }>; width?: number; height?: number };
const SETS: Record<string, IconSet> = { 'simple-icons': simpleIcons as IconSet };

const BOX = 48;
const C = BOX / 2;
const fmt = (n: number) => Math.round(n * 100) / 100;

/** A closed path from a polar radius function, for the scalloped shapes. */
function polar(radius: (angle: number) => number, points = 144) {
  const d: string[] = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * Math.PI * 2 - Math.PI / 2;
    const r = radius(a);
    d.push(`${i === 0 ? 'M' : 'L'}${fmt(C + r * Math.cos(a))} ${fmt(C + r * Math.sin(a))}`);
  }
  return `${d.join('')}Z`;
}

const SHAPES: Record<Brand['shape'], string> = {
  cookie: polar((a) => 21.5 + 1.6 * Math.cos(9 * a)),
  clover: polar((a) => 19.5 + 3.6 * Math.cos(4 * a)),
  burst: polar((a) => 21.8 + 1.2 * Math.cos(12 * a)),
  // Superellipse: |x|^4 + |y|^4 = r^4.
  squircle: polar((a) => 22.5 / Math.pow(Math.pow(Math.abs(Math.cos(a)), 4) + Math.pow(Math.abs(Math.sin(a)), 4), 0.25)),
  arch: 'M3 41V24A21 21 0 0 1 45 24V41Q45 45 41 45H7Q3 45 3 41Z',
};

const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/** Finished SVG markup for a brand's mark. `className` sizes it (for example "size-6"). */
export function brandMarkSvg(brand: Brand, className = 'size-6'): string {
  let inner: string;
  if ('icon' in brand.mark) {
    const [prefix, name] = brand.mark.icon.split(':') as [string, string];
    const set = SETS[prefix];
    const icon = set?.icons[name];
    if (!icon) throw new Error(`brand ${brand.id}: icon "${brand.mark.icon}" not found`);
    const w = icon.width ?? set.width ?? 24;
    const h = icon.height ?? set.height ?? 24;
    const scale = 26 / Math.max(w, h);
    inner = `<g color="#fff" transform="translate(${fmt(C - (w * scale) / 2)} ${fmt(C - (h * scale) / 2)}) scale(${fmt(scale)})">${icon.body}</g>`;
  } else {
    const text = escape(brand.mark.monogram);
    const size = text.length === 1 ? 24 : text.length === 2 ? 19 : 15;
    inner = `<text x="${C}" y="${C}" dy="0.35em" text-anchor="middle" font-size="${size}" font-weight="700" fill="#fff" class="font-display">${text}</text>`;
  }
  return `<svg viewBox="0 0 ${BOX} ${BOX}" class="${className} shrink-0" aria-hidden="true" focusable="false"><path d="${SHAPES[brand.shape]}" fill="${brand.tone}" class="stroke-outline-variant" stroke-width="1"/>${inner}</svg>`;
}
