// What the profile can honestly say about a shopper, worked out from their
// orders with the rules in src/data/insights.json, never made up:
//
// - Tier: lifetime spend on orders that were not cancelled, against the tiers'
//   minimum spend (loyaltyTiers in shop.json, in the shop's currency). Only
//   for shops whose plan includes loyalty.
// - Style notes: purchases are weighted by recency (a purchase counts half as
//   much after halfLifeDays). A category or brand is noted when it holds at
//   least its share of weighted spend AND enough pieces were bought; a size is
//   noted for a category when it is that share of the category's sized pieces
//   AND was bought often enough. A brand is only noted in a shop that sells
//   several. With too little history, nothing is noted.
import type { Order } from '@/lib/account';
import insightRules from '@/data/insights.json';
import { hasFeature } from '@/lib/plan';
import { kept as keptOf, refundedCents } from '@/lib/returns';
import { shop, type LoyaltyTier } from '@/lib/shop';
import { statusById } from '@/lib/site-data';

export interface PieceFacts {
  category: string;
  brand: string;
}

export type Insight =
  | { kind: 'category'; id: string; share: number; pieces: number }
  | { kind: 'size'; category: string; size: string; share: number; pieces: number }
  | { kind: 'brand'; id: string; share: number; pieces: number };

export interface Insights {
  tier?: LoyaltyTier;
  /** The next tier up and what is left to reach it, in base-currency cents. */
  next?: { tier: LoyaltyTier; remainingCents: number };
  spentCents: number;
  insights: Insight[];
}

type Rules = typeof insightRules;
const DAY = 86_400_000;
const NO_SIZE = new Set(['one-size']);

const counts = (o: Order) => (statusById(o.status)?.step ?? 0) >= 0;

export function shopperInsights(orders: Order[], pieces: Record<string, PieceFacts>, now = Date.now(), rules: Rules = insightRules, loyalty: LoyaltyTier[] = hasFeature('loyalty') ? (shop.loyaltyTiers ?? []) : []): Insights {
  const kept = orders.filter(counts);
  const spentCents = kept.reduce((n, o) => n + o.totalCents - refundedCents(o), 0);
  const tiers = [...loyalty].sort((a, b) => a.minSpend - b.minSpend);
  const tier = [...tiers].reverse().find((t) => spentCents >= t.minSpend * 100) ?? tiers[0];
  const above = tier && tiers.find((t) => t.minSpend > tier.minSpend);

  // Weighted spend and piece counts per category, brand and category size.
  const weight = (o: Order) => Math.pow(0.5, Math.max(0, now - Date.parse(o.createdAt)) / DAY / rules.halfLifeDays);
  const spend = { category: new Map<string, number>(), brand: new Map<string, number>() };
  const pieceCount = { category: new Map<string, number>(), brand: new Map<string, number>() };
  const sizes = new Map<string, Map<string, number>>();
  let total = 0;
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  for (const o of kept) {
    const w = weight(o);
    for (const line of keptOf(o)) {
      const facts = pieces[line.productId];
      if (!facts) continue;
      const value = line.unitPriceCents * line.quantity * w;
      total += value;
      add(spend.category, facts.category, value);
      add(spend.brand, facts.brand, value);
      add(pieceCount.category, facts.category, line.quantity);
      add(pieceCount.brand, facts.brand, line.quantity);
      if (!NO_SIZE.has(line.size)) {
        const bySize = sizes.get(facts.category) ?? new Map<string, number>();
        add(bySize, line.size, line.quantity);
        sizes.set(facts.category, bySize);
      }
    }
  }

  const insights: Insight[] = [];
  const leader = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0];
  // A favourite brand means nothing in a shop that sells only one.
  const severalBrands = new Set(Object.values(pieces).map((p) => p.brand)).size > 1;
  if (total > 0) {
    const cat = leader(spend.category);
    if (cat && cat[1] / total >= rules.categoryShare && (pieceCount.category.get(cat[0]) ?? 0) >= rules.categoryMinPieces)
      insights.push({ kind: 'category', id: cat[0], share: cat[1] / total, pieces: pieceCount.category.get(cat[0])! });
    const brand = leader(spend.brand);
    if (brand && severalBrands && brand[1] / total >= rules.brandShare && (pieceCount.brand.get(brand[0]) ?? 0) >= rules.brandMinPieces)
      insights.push({ kind: 'brand', id: brand[0], share: brand[1] / total, pieces: pieceCount.brand.get(brand[0])! });
    for (const [category, bySize] of sizes) {
      const sized = [...bySize.values()].reduce((n, v) => n + v, 0);
      const top = leader(bySize);
      if (top && top[1] >= rules.sizeMinPieces && top[1] / sized >= rules.sizeShare)
        insights.push({ kind: 'size', category, size: top[0], share: top[1] / sized, pieces: top[1] });
    }
  }

  return {
    ...(tier ? { tier } : {}),
    spentCents,
    insights,
    ...(above ? { next: { tier: above, remainingCents: above.minSpend * 100 - spentCents } } : {}),
  };
}
