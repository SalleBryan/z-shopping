export const SITE = {
  name: 'Z-Shopping',
  description: 'Shoes, bags and clothing, curated by Z-Shopping.',
  // Prices in src/data/products.json are whole units of this currency.
  currency: 'EUR',
  locale: 'en-GB',
} as const;

export const CATEGORIES = [
  {
    id: 'shoes',
    label: 'Shoes',
    icon: 'material-symbols:steps-outline-rounded',
    title: 'Shoes and Sneakers',
    blurb: 'Discover our collection of footwear, which brings new definitions to comfort and reliability.',
  },
  {
    id: 'bags',
    label: 'Bags',
    icon: 'material-symbols:shopping-bag-outline-rounded',
    title: 'Bags',
    blurb: 'Woven totes and crossbody bags made for everyday carry.',
  },
  {
    id: 'clothing',
    label: 'Clothing',
    icon: 'material-symbols:apparel-outline-rounded',
    title: 'Clothing',
    blurb: 'Knitwear, overshirts and polos with a relaxed, tailored feel.',
  },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]['id'];

export function formatPrice(amount: number): string {
  return new Intl.NumberFormat(SITE.locale, {
    style: 'currency',
    currency: SITE.currency,
    maximumFractionDigits: 0,
  }).format(amount);
}
