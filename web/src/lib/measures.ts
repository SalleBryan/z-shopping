// The measurements of a product, taken on the product itself: which ones each
// kind has, and which size is closest to one the shopper owns. They are kept in
// whole millimetres. The rules are in src/data/measures.json; the API checks
// what is saved by the same ones (infra/functions/pieces.py).
import rules from '@/data/measures.json';

export type MeasureId = keyof typeof rules.measures;
/** Millimetres, by size and then by measurement. */
export type Measures = Record<string, Partial<Record<string, number>>>;
/** Centimetres or inches; watches and rings go by the millimetre in both. */
export type Unit = 'cm' | 'in';
interface Rule {
  least: number;
  most: number;
  near: number;
  unit?: string;
}
export interface Kind {
  drawing: string;
  measures: MeasureId[];
}

const kinds = rules.kinds as Record<string, Kind>;
export const measureRules = rules.measures as Record<MeasureId, Rule>;
export const kindOf = (category: string, subcategory: string): Kind | undefined => kinds[subcategory] ?? kinds[category];
export const unitFor = (country: string): Unit => (rules.inches.includes(country) ? 'in' : 'cm');
/** Whether it is said in millimetres everywhere. */
export const inMillimetres = (id: MeasureId) => measureRules[id].unit === 'mm';

const MM_PER_INCH = 25.4;
/** Someone's own writing, "52,5" too, in whole millimetres; nothing when it is not a number. */
export function readLength(text: string, id: MeasureId, unit: Unit = 'cm'): number | undefined {
  const clean = text.trim().replace(',', '.');
  if (!/^\d{1,4}(\.\d{0,2})?$/.test(clean)) return undefined;
  return Math.round(Number(clean) * (inMillimetres(id) ? 1 : unit === 'in' ? MM_PER_INCH : 10));
}
const inUnit = (mm: number, id: MeasureId, unit: Unit) => (inMillimetres(id) ? mm : unit === 'in' ? mm / MM_PER_INCH : mm / 10);
/** As it is written in a field. */
export const writeLength = (mm: number, id: MeasureId, intl: string, unit: Unit = 'cm') => new Intl.NumberFormat(intl, { maximumFractionDigits: 1, useGrouping: false }).format(inUnit(mm, id, unit));
/** With its unit: "52 cm". */
export const sayLength = (mm: number, id: MeasureId, intl: string, unit: Unit = 'cm') =>
  new Intl.NumberFormat(intl, { style: 'unit', unit: inMillimetres(id) ? 'millimeter' : unit === 'in' ? 'inch' : 'centimeter', maximumFractionDigits: 1 }).format(inUnit(mm, id, unit));

export const isLength = (id: MeasureId, mm: number | undefined): mm is number => mm !== undefined && Number.isInteger(mm) && mm >= measureRules[id].least && mm <= measureRules[id].most;

interface Measured {
  category: string;
  subcategory: string;
  sizes: string[];
  measures?: Measures;
}
/** What was filled in for the sizes and the kind it has now. */
const filled = (p: Measured) => {
  const ids = kindOf(p.category, p.subcategory)?.measures ?? [];
  return p.sizes.flatMap((size) => ids.flatMap((id) => (p.measures?.[size]?.[id] === undefined ? [] : [{ size, id, mm: p.measures[size]![id]! }])));
};
/** Only what can be kept: of the sizes and the kind it has, and numbers that make sense. Nothing at all when none is left. */
export function tidyMeasures(p: Measured): Measures | undefined {
  const kept: Measures = {};
  for (const { size, id, mm } of filled(p)) if (isLength(id, mm)) (kept[size] ??= {})[id] = mm;
  return Object.keys(kept).length ? kept : undefined;
}
export const wrongMeasures = (p: Measured) => filled(p).some(({ id, mm }) => !isLength(id, mm));
/** The sizes with every measurement of their kind. */
export function measuredSizes(p: Measured): string[] {
  const ids = kindOf(p.category, p.subcategory)?.measures ?? [];
  return ids.length ? p.sizes.filter((s) => ids.every((id) => isLength(id, p.measures?.[s]?.[id]))) : [];
}
/** The size before this one, when it measures more than this one does: most likely a slip. Sizes go from small to large. */
export function largerBefore(p: Measured, size: string, id: MeasureId): string | undefined {
  const mm = p.measures?.[size]?.[id];
  if (!isLength(id, mm)) return undefined;
  const before = p.sizes.slice(0, p.sizes.indexOf(size)).findLast((s) => isLength(id, p.measures?.[s]?.[id]));
  return before !== undefined && p.measures![before]![id]! > mm ? before : undefined;
}

export interface Difference {
  id: MeasureId;
  /** How much more the product has than what the shopper owns; 0 when they are the same. */
  by: number;
}
export interface Closest {
  size: string;
  /** Every measurement is close; otherwise it is only the least far. */
  close: boolean;
  differences: Difference[];
}
/**
 * The size closest to one the shopper owns. Each difference counts by how many
 * times it goes into what is near for that measurement; the size with the
 * smallest sum is the closest, and the larger one of two that are equal, since
 * a little room is easier to live with. Sizes that lack one of the
 * measurements given are left out.
 */
export function closestSize(sizes: string[], measures: Measures, mine: Partial<Record<MeasureId, number>>): Closest | undefined {
  const given = (Object.entries(mine) as [MeasureId, number | undefined][]).filter((x): x is [MeasureId, number] => isLength(...x));
  if (!given.length) return undefined;
  let best: { size: string; sum: number } | undefined;
  for (const size of sizes) {
    const own = measures[size];
    if (!own || given.some(([id]) => own[id] === undefined)) continue;
    const sum = given.reduce((n, [id, mm]) => n + Math.abs(own[id]! - mm) / measureRules[id].near, 0);
    if (!best || sum <= best.sum) best = { size, sum };
  }
  if (!best) return undefined;
  const { size } = best;
  const all = given.map(([id, mm]) => ({ id, by: measures[size]![id]! - mm }));
  return {
    size,
    close: all.every(({ id, by }) => Math.abs(by) <= measureRules[id].near),
    differences: all.map(({ id, by }) => ({ id, by: Math.abs(by) <= measureRules[id].near / 5 ? 0 : by })),
  };
}
