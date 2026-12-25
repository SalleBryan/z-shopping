import { describe, expect, it } from 'vitest';
import { FEATURE_ICONS, FEATURES, featuresOf, planDiffers, PLANS, planIncludes } from '@/lib/plan';

describe('plans', () => {
  it('gives every feature to a plan that exists', () => {
    for (const plan of Object.values(FEATURES)) expect(PLANS).toContain(plan);
  });
  it('includes a feature from its own tier upwards', () => {
    expect(planIncludes('essential', 'loyalty')).toBe(false);
    expect(planIncludes('pro', 'loyalty')).toBe(false);
    expect(planIncludes('prestige', 'loyalty')).toBe(true);
  });
  it('says what a shop gains and loses by moving', () => {
    expect(planDiffers('essential', 'prestige')).toEqual({ gains: Object.keys(FEATURES), loses: [] });
    expect(planDiffers('prestige', 'pro')).toEqual({ gains: [], loses: featuresOf('prestige') });
    expect(planDiffers('pro', 'pro')).toEqual({ gains: [], loses: [] });
    // What it was given on its own neither comes nor goes with a plan.
    expect(planDiffers('pro', 'essential', ['warehouses']).loses).not.toContain('warehouses');
    expect(planDiffers('essential', 'pro', ['warehouses']).gains).not.toContain('warehouses');
  });
  it('has a picture for every feature', () => expect(Object.keys(FEATURE_ICONS).sort()).toEqual(Object.keys(FEATURES).sort()));
  it('honours a feature sold on its own', () => {
    expect(planIncludes('essential', 'loyalty', ['loyalty'])).toBe(true);
  });
});
