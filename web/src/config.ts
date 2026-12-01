export const SITE = {
  name: 'Z-Shopping',
  description: 'Shoes, bags and clothing, curated by Z-Shopping.',
  // Prices in src/data/products.json are whole units of this currency.
  currency: 'EUR',
  locale: 'en-GB',
} as const;

// Categories, subcategories and home-page picks live in src/data/*.json (see src/lib/catalog.ts).

export function formatPrice(amount: number): string {
  return new Intl.NumberFormat(SITE.locale, {
    style: 'currency',
    currency: SITE.currency,
    maximumFractionDigits: 0,
  }).format(amount);
}
