// Product search shared by the header and the search page. Rules, in order
// of weight: a whole word matched, a word starting with what was typed, the
// text found inside a word, then a near miss (two letters the wrong way round
// in words of four letters, one typo from five, two from eight, always
// starting with the same letter). Near misses only show when nothing matches as
// typed. Every typed word must match somewhere (brand, name, type, category, or
// what else people call them, in any language); little words such as "for" are
// left out, and a size finds what is made in it. The last word counts as
// unfinished, so "jord" already finds Jordan. Accents and case never matter,
// nor does it whether "t-shirt" is written in one word. What is sold out comes
// after what is not. The numbers and words are in src/data/search.json.
import SEARCH from '@/data/search.json';

export interface Searchable {
  id: string;
  name: string;
  brandName: string;
  category: string;
  subcategory: string;
  /** What the category is called, when `category` is its id. */
  categoryLabel?: string;
  /** Extra words people may type (colours, other names for what it is). */
  keywords?: string[];
  sizes?: string[];
  soldOut?: boolean;
}

/** What else people call a piece of this category and kind, in every language. */
export const otherWords = (category: string, subcategory: string): string[] => [category, subcategory].flatMap((id) => (SEARCH.words as Record<string, string[]>)[id] ?? []);

export interface Ranked<T> {
  item: T;
  score: number;
}

/** Lower case without accents or punctuation, so "Hermès" and "hermes" meet. */
export function fold(text: string, locale = 'en'): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase(locale)
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const words = (text: string, locale: string) => fold(text, locale).split(' ').filter(Boolean);

/** Optimal string alignment distance, stopping early once it passes `max`. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      row.push(v);
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    prev2.splice(0, prev2.length, ...prev);
    prev = row;
  }
  return prev[b.length]!;
}

/** The words of a text, and each two beside each other as one, so "tshirt" finds "T-shirt". */
function spelled(text: string, locale: string): string[] {
  const all = words(text, locale);
  return [...all, ...all.slice(1).map((w, i) => all[i]! + w)];
}

const allowedTypos = (token: string) => (token.length >= SEARCH.twoTyposFrom ? 2 : token.length >= SEARCH.oneTypoFrom ? 1 : 0);

/** How well one typed word matches one word of the product, 0 when it does not. */
function wordScore(token: string, word: string, last: boolean, near: boolean): number {
  if (word === token) return SEARCH.score.exact;
  if (word.startsWith(token)) return last ? SEARCH.score.prefix : SEARCH.score.prefix * 0.8;
  if (token.length >= 3 && word.includes(token)) return SEARCH.score.inside;
  if (!near) return 0;
  // "nkie" is Nike, while "robe" is not "rose".
  if (token.length >= SEARCH.swapFrom && token.length < SEARCH.oneTypoFrom && token[0] === word[0] && [...token].sort().join() === [...word].sort().join()) return SEARCH.score.nearMiss;
  const typos = allowedTypos(token);
  // A near miss must still start with the same letter, so "gold" never finds "old".
  if (typos && token[0] === word[0]) {
    // Compare with the word, or with its start while the word is still being typed.
    const target = last && word.length > token.length ? word.slice(0, token.length) : word;
    if (editDistance(token, target, typos) <= typos) return SEARCH.score.nearMiss;
  }
  return 0;
}

type Fields = { words: string[]; weight: number }[];

function fieldsOf(item: Searchable, locale: string): Fields {
  return [
    { words: spelled(item.brandName, locale), weight: SEARCH.weight.brand },
    { words: spelled(item.name, locale), weight: SEARCH.weight.name },
    { words: spelled(item.subcategory, locale), weight: SEARCH.weight.type },
    { words: spelled(item.categoryLabel ?? item.category, locale), weight: SEARCH.weight.type },
    { words: (item.keywords ?? []).flatMap((k) => spelled(k, locale)), weight: SEARCH.weight.keyword },
  ];
}

/** The words of a query that say something, and the sizes it names ("size 42"). */
function asked(query: string, locale: string): { tokens: string[]; sizes: string[] } {
  const all = words(query, locale);
  const sizes = all.filter((_, i) => i > 0 && SEARCH.sizeWords.includes(all[i - 1]!));
  const rest = all.filter((w, i) => !SEARCH.sizeWords.includes(w) && !(i > 0 && SEARCH.sizeWords.includes(all[i - 1]!)));
  const telling = rest.filter((w) => !SEARCH.ignore.includes(w));
  // Someone typing "la" may be on their way to a name, so a query is never emptied.
  return { tokens: telling.length || sizes.length ? telling : rest, sizes };
}

/** Score one product against a query; 0 means it does not match. `near` forgives typos. */
export function scoreItem(item: Searchable, query: string, locale = 'en', near = true): number {
  const { tokens, sizes } = asked(query, locale);
  if (!tokens.length && !sizes.length) return 0;
  const made = new Set((item.sizes ?? []).flatMap((s) => words(s, locale)));
  if (sizes.some((s) => !made.has(s))) return 0;
  const fields = fieldsOf(item, locale);
  let total = sizes.length * SEARCH.score.exact * SEARCH.weight.size;
  for (const [i, token] of tokens.entries()) {
    const last = i === tokens.length - 1;
    let best = made.has(token) && /\d/.test(token) ? SEARCH.score.exact * SEARCH.weight.size : 0;
    for (const f of fields) for (const w of f.words) best = Math.max(best, wordScore(token, w, last, near) * f.weight);
    if (!best) return 0;
    total += best;
  }
  // A name that starts with the whole query reads as the intended piece.
  if (fold(`${item.brandName} ${item.name}`, locale).startsWith(fold(query, locale)) || fold(item.name, locale).startsWith(fold(query, locale))) total += SEARCH.score.startsWithQuery;
  return total;
}

/** Products matching the query, best first and sold out last; ties keep their original order. */
export function rank<T extends Searchable>(items: T[], query: string, locale = 'en'): Ranked<T>[] {
  const found = (near: boolean) => items.map((item, i) => ({ item, score: scoreItem(item, query, locale, near), i })).filter((r) => r.score > 0);
  const exact = found(false);
  return (exact.length ? exact : found(true))
    .sort((a, b) => Number(!!a.item.soldOut) - Number(!!b.item.soldOut) || b.score - a.score || a.i - b.i)
    .map(({ item, score }) => ({ item, score }));
}

/** The same order, with what is sold out after the rest. */
export const soldOutLast = <T extends { soldOut?: boolean }>(items: T[]): T[] => [...items.filter((x) => !x.soldOut), ...items.filter((x) => x.soldOut)];

/**
 * The query with its unfinished last word completed from the best matches,
 * keeping what was typed exactly as typed ("jor" becomes "jordan"). Returns
 * '' when there is nothing sensible to suggest.
 */
export function complete<T extends Searchable>(ranked: Ranked<T>[], query: string, locale = 'en'): string {
  if (!query || /\s$/.test(query)) return '';
  const typed = query.split(/\s+/).pop() ?? '';
  const token = fold(typed, locale);
  if (token.length < SEARCH.completeFrom) return '';
  const counts = new Map<string, { word: string; n: number; score: number }>();
  for (const { item, score } of ranked.slice(0, SEARCH.completeFromTop)) {
    const seen = new Set<string>();
    for (const raw of `${item.brandName} ${item.name}`.split(/[\s/]+/)) {
      const word = raw.replace(/[^\p{L}\p{N}'’-]/gu, '');
      const key = fold(word, locale);
      if (!key || key === token || !key.startsWith(token) || seen.has(key)) continue;
      seen.add(key);
      const c = counts.get(key) ?? { word, n: 0, score: 0 };
      c.n += 1;
      c.score = Math.max(c.score, score);
      counts.set(key, c);
    }
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n || b.score - a.score)[0];
  if (!best) return '';
  // Keep the shopper's own letters; add only the rest of the word.
  return query + best.word.slice(typed.length).toLocaleLowerCase(locale);
}

/** Splits text into plain and matched parts, for highlighting what was typed. */
export function highlight(text: string, query: string, locale = 'en'): { text: string; hit: boolean }[] {
  const tokens = words(query, locale).filter((t) => t.length > 0);
  if (!tokens.length) return [{ text, hit: false }];
  const parts: { text: string; hit: boolean }[] = [];
  const re = /[\p{L}\p{N}'’]+|[^\p{L}\p{N}'’]+/gu;
  for (const m of text.matchAll(re)) {
    const piece = m[0];
    const key = fold(piece, locale);
    const token = key ? tokens.find((t) => key.startsWith(t)) : undefined;
    if (token) {
      // Map the folded length back onto the original letters (accents fold to one letter each).
      let cut = 0;
      let seen = 0;
      while (cut < piece.length && seen < token.length) {
        if (fold(piece[cut]!, locale)) seen++;
        cut++;
      }
      parts.push({ text: piece.slice(0, cut), hit: true });
      if (cut < piece.length) parts.push({ text: piece.slice(cut), hit: false });
    } else parts.push({ text: piece, hit: false });
  }
  // Merge neighbouring parts of the same kind.
  return parts.reduce<{ text: string; hit: boolean }[]>((out, p) => {
    const prev = out[out.length - 1];
    if (prev && prev.hit === p.hit) prev.text += p.text;
    else out.push({ ...p });
    return out;
  }, []);
}
