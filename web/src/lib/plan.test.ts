import { describe, expect, it } from 'vitest';
import { FEATURES, PLANS, planIncludes } from '@/lib/plan';

describe('plans', () => {
  it('gives every feature to a plan that exists', () => {
    for (const plan of Object.values(FEATURES)) expect(PLANS).toContain(plan);
  });
  it('includes a feature from its own tier upwards', () => {
    expect(planIncludes('essential', 'loyalty')).toBe(false);
    expect(planIncludes('pro', 'loyalty')).toBe(false);
    expect(planIncludes('prestige', 'loyalty')).toBe(true);
  });
  it('honours a feature sold on its own', () => {
    expect(planIncludes('essential', 'loyalty', ['loyalty'])).toBe(true);
  });
});
