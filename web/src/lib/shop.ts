// The shop this build is for: who it is, what it sells in and which plan it is
// on, from src/shops/<SHOP>/shop.json ("@shop" is that folder, see shop.mjs).
// Islands import this too, so it stays free of heavy imports; the file is
// validated at build time in src/lib/catalog.ts.
import type { Emblem } from '@/lib/emblem.mjs';
import type { Localized } from '@/lib/i18n';
import shopJson from '@shop/shop.json';

export interface LoyaltyTier {
  id: string;
  label: Record<string, string>;
  /** Lifetime spend that reaches this tier, in whole units of the shop's currency. */
  minSpend: number;
}

export interface Business {
  name: string;
  /** The address, a line each. */
  address: string[];
  phone?: string;
  /** With its country code, for a chat. */
  whatsapp?: string;
  email?: string;
  /** Registration and tax numbers, each with what it is called there. */
  ids?: { label: Localized; value: string }[];
}

/** Whether customers can come, and how to find it. */
export interface ShopPlace {
  visits: 'welcome' | 'online';
  /** Where to come, when that is not the registered address. */
  address?: string[];
  /** What it is close to, as people say it there. */
  landmark?: Localized;
  /** On a map: latitude, longitude. */
  point?: string;
}
/** From one time to another on the same day, such as 09:00 to 18:00; a day can end at 24:00. */
export type Span = [from: string, to: string];
export interface ShopHours {
  /** Monday first; none for a day it is closed. */
  days: Span[][];
  /** The time zone they are in, when the shop's country has several. */
  zone?: string;
}

export interface Shop {
  id: string;
  name: string;
  /** The word set beside the emblem, when it is not simply the name. */
  wordmark?: string;
  description: Localized;
  /** The shop's own address on the web, for canonical links. */
  url: string;
  /** One of the plans in src/data/plans.json. */
  plan: string;
  /** Features sold on top of the plan. */
  extras?: string[];
  /** The platform stopped it from taking orders (infra/functions/terms.py). Only ever published, never in the file. */
  suspended?: boolean;
  /** The emblem it chose since it was set up; without one, emblem.svg is as it was drawn. */
  emblem?: Emblem;
  /** The colour the theme is generated from (pnpm shop:theme). */
  themeSeed: string;
  /** Where the shop is: the market shown when a shopper's own cannot be told. */
  country: string;
  /** What every price in the shop's files is written in. */
  currency: string;
  /** Languages offered, the first one being the default. */
  locales: { id: string; intl: string }[];
  maxQuantityPerLine: number;
  lowStockThreshold: number;
  /** An order to be paid online keeps its pieces this many minutes; an account has at most this many orders not paid yet. */
  holds: { minutes: number; unpaidOrders: number };
  /** The code a customer gives the courier: its length, how many wrong ones are taken, and how many days the courier's link works. */
  handover: { digits: number; tries: number; days: number };
  loyaltyTiers?: LoyaltyTier[];
  /** Who sells, as receipts must name them: the registered name, address and registration numbers. */
  business?: Business;
  place?: ShopPlace;
  /** When customers can come, or when it answers if they cannot. */
  hours?: ShopHours;
}

export const shop: Shop = shopJson as Shop;
