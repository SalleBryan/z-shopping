// What the shop's plan includes (src/data/plans.json). Hiding a feature here
// is presentation only: a feature with an API must be refused there as well.
import plansJson from '@/data/plans.json';
import { shop } from '@/lib/shop';

export type Feature = keyof typeof plansJson.features;
export const PLANS: string[] = plansJson.plans;
export const FEATURES: Record<Feature, string> = plansJson.features;
export const FEATURE_ICONS: Record<Feature, string> = plansJson.icons;
/** The features a plan adds to the one below it. */
export const featuresOf = (plan: string) => (Object.keys(FEATURES) as Feature[]).filter((f) => FEATURES[f] === plan);

/** Whether a plan includes a feature, or the shop bought it on its own. */
export const planIncludes = (plan: string, feature: Feature, extras: string[] = []): boolean =>
  extras.includes(feature) || PLANS.indexOf(plan) >= PLANS.indexOf(FEATURES[feature]);

/** What a shop gains and loses by moving to another plan; what it was given on its own stays. */
export function planDiffers(from: string, to: string, extras: string[] = []) {
  const has = (plan: string) => (Object.keys(FEATURES) as Feature[]).filter((f) => planIncludes(plan, f, extras));
  const [before, after] = [has(from), has(to)];
  return { gains: after.filter((f) => !before.includes(f)), loses: before.filter((f) => !after.includes(f)) };
}

export const hasFeature = (feature: Feature): boolean => planIncludes(shop.plan, feature, shop.extras);
