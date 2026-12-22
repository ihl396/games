import { describe, expect, it } from 'vitest';
import type { PublicQuestion } from '../shared/src/index';
import { botName, draw, planBid, PriceMemory } from './strategy';

const question: PublicQuestion = {
  id: 'unknown-gift', type: 'single', product: {
    id: 'unknown-product', name: 'Mystery gift', brand: 'Workshop', description: 'A festive gift', packageSize: '1 unit',
    specs: [], category: 'novelty', retailer: 'Corner shop', membershipPricing: false, imageUrl: '/media/novelty.svg',
  },
};

describe('public-information bot strategy', () => {
  it('has distinct festive names within the protocol limit, including collision suffixes', () => {
    const names = Array.from({ length: 160 }, (_, index) => botName(index + 1));
    expect(new Set(names).size).toBe(160);
    expect(names.every(name => name.length <= 20)).toBe(true);
  });
  it('is deterministic, noisy, bounded, and lowers a previous price guess on a rebid', () => {
    const memory = new PriceMemory();
    const plans = Array.from({ length: 80 }, (_, index) => planBid(99, index + 1, question, 1, memory));
    expect(plans).toEqual(Array.from({ length: 80 }, (_, index) => planBid(99, index + 1, question, 1, memory)));
    expect(new Set(plans.map(plan => JSON.stringify(plan.value))).size).toBeGreaterThan(20);
    expect(plans.some(plan => plan.missesDeadline)).toBe(true);
    for (const [index, plan] of plans.entries()) {
      expect(plan.suggestionFraction).toBeLessThan(plan.bidFraction);
      expect(plan.bidFraction).toBeLessThan(0.9);
      expect(plan.value.kind).toBe('price');
      if (plan.value.kind !== 'price') throw new Error('Expected price');
      expect(plan.value.amountCents).toBeGreaterThanOrEqual(1);
      const retry = planBid(99, index + 1, question, 2, memory, plan.value);
      if (retry.value.kind !== 'price') throw new Error('Expected price');
      expect(retry.value.amountCents).toBeLessThan(plan.value.amountCents);
    }
    expect(draw(99, 'one')).not.toBe(draw(100, 'one'));
  });
});
