import { expect, it } from 'vitest';
import { itemCount } from './itemCount';

it('distinguishes cart quantities without repeating counts for single units', () => {
  expect(itemCount([{ quantity: 1 }])).toBe('1 product');
  expect(itemCount([{ quantity: 3 }])).toBe('1 product · 3 units');
  expect(itemCount([2, 2, 1, 2, 2, 1].map(quantity => ({ quantity })))).toBe('6 products · 10 units');
  expect(itemCount([{ quantity: 1 }, { quantity: 1 }])).toBe('2 products');
});
