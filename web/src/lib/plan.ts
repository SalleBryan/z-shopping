// What the shop's plan includes (src/data/plans.json). Hiding a feature here
// is presentation only: a feature with an API must be refused there as well.
import plansJson from '@/data/plans.json';
import { shop } from '@/lib/shop';

export type Feature = keyof typeof plansJson.features;
export const PLANS: string[] = plansJson.plans;
export const FEATURES: Record<Feature, string> = plansJson.features;

/** Whether a plan includes a feature, or the shop bought it on its own. */
export const planIncludes = (plan: string, feature: Feature, extras: string[] = []): boolean =>
  extras.includes(feature) || PLANS.indexOf(plan) >= PLANS.indexOf(FEATURES[feature]);

export const hasFeature = (feature: Feature): boolean => planIncludes(shop.plan, feature, shop.extras);
