// Brand marks: every brand's own logo inside the same round badge, from
// the shop's brands.json. Logos come from an Iconify set (drawn white on the
// brand's tone), an official file in its public/brands/ (on a light disc), or the
// house emblem. Built to SVG at build time so no icon set ships to the
// browser; islands receive the finished markup.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import simpleIcons from '@iconify-json/simple-icons/icons.json';
import type { Brand } from '@/lib/catalog';
import { emblemSvg } from '@/lib/logo';
import { SHOP_DIR } from '../../shop.mjs';

type IconSet = { icons: Record<string, { body: string; width?: number; height?: number }>; width?: number; height?: number };
const SETS: Record<string, IconSet> = { 'simple-icons': simpleIcons as IconSet };

const BOX = 48;
const C = BOX / 2;
const R = 23;
/** The logo sits inside this square, centred, so long wordmarks keep clear of the rim. */
const LOGO = 26;
const fmt = (n: number) => Math.round(n * 100) / 100;
/** Width over height of a logo file in the shop's public/: an SVG's viewBox, or a PNG's header. */
const aspects = new Map<string, number>();
function aspectOf(path: string): number {
  if (aspects.has(path)) return aspects.get(path)!;
  const file = readFileSync(join(process.cwd(), SHOP_DIR, 'public', path));
  let ratio = 1;
  if (path.endsWith('.webp')) throw new Error(`${path}: give WebP logos fill: true, or use SVG or PNG`);
  if (path.endsWith('.png')) ratio = file.readUInt32BE(16) / file.readUInt32BE(20);
  else {
    const box = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(file.toString('utf8'));
    if (!box) throw new Error(`${path} needs a viewBox so it can scale`);
    ratio = Number(box[1]) / Number(box[2]);
  }
  aspects.set(path, ratio);
  return ratio;
}

/** The largest box of a given aspect that fits inside a circle of radius r, centred. */
function fitInCircle(aspect: number, r: number) {
  const h = (2 * r) / Math.sqrt(1 + aspect * aspect);
  return { w: h * aspect, h };
}

const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/** Finished SVG markup for a brand's mark. `className` sizes it (for example "size-6"). */
export function brandMarkSvg(brand: Brand, className = 'size-6'): string {
  const mark = brand.mark;
  let disc = brand.tone;
  let inner: string;
  if ('icon' in mark) {
    const [prefix, name] = mark.icon.split(':') as [string, string];
    const set = SETS[prefix];
    const icon = set?.icons[name];
    if (!icon) throw new Error(`brand ${brand.id}: icon "${mark.icon}" not found`);
    const w = icon.width ?? set.width ?? 24;
    const h = icon.height ?? set.height ?? 24;
    const scale = LOGO / Math.max(w, h);
    inner = `<g color="#fff" fill="#fff" transform="translate(${fmt(C - (w * scale) / 2)} ${fmt(C - (h * scale) / 2)}) scale(${fmt(scale)})">${icon.body}</g>`;
  } else if ('image' in mark) {
    if (mark.fill) {
      // A square logo on its own colour: clipped to the badge, edge to edge.
      const clip = `bm-clip-${brand.id}`;
      inner = `<clipPath id="${clip}"><circle cx="${C}" cy="${C}" r="${R}"/></clipPath><image href="${escape(mark.image)}" x="${C - R}" y="${C - R}" width="${2 * R}" height="${2 * R}" clip-path="url(#${clip})" preserveAspectRatio="xMidYMid slice"/><circle cx="${C}" cy="${C}" r="${R}" fill="none" class="stroke-outline-variant" stroke-width="1"/>`;
    } else {
      // Official files are usually dark on transparent, so they sit on a light disc.
      disc = '#ffffff';
      const { w, h } = fitInCircle(aspectOf(mark.image), R - 4);
      inner = `<image href="${escape(mark.image)}" x="${fmt(C - w / 2)}" y="${fmt(C - h / 2)}" width="${fmt(w)}" height="${fmt(h)}" preserveAspectRatio="xMidYMid meet"/>`;
    }
  } else if ('emblem' in mark) {
    const size = 34;
    inner = emblemSvg(`bm-${brand.id}`, '').replace('<svg ', `<svg x="${C - size / 2}" y="${C - size / 2}" width="${size}" height="${size}" `);
  } else {
    const text = escape(mark.monogram);
    const size = text.length === 1 ? 22 : text.length === 2 ? 17 : 13;
    inner = `<text x="${C}" y="${C}" dy="0.35em" text-anchor="middle" font-size="${size}" font-weight="600" letter-spacing="0.04em" fill="#fff" class="font-display">${text}</text>`;
  }
  return `<svg viewBox="0 0 ${BOX} ${BOX}" class="${className} shrink-0" aria-hidden="true" focusable="false"><circle cx="${C}" cy="${C}" r="${R}" fill="${disc}" class="stroke-outline-variant" stroke-width="1"/>${inner}</svg>`;
}
