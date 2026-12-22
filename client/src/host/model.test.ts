import { describe, expect, it } from 'vitest';
import { placeLabel } from './model';

describe('placeLabel', () => {
  it.each([
    [1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [5, '5th'],
    [6, '6th'], [7, '7th'], [8, '8th'], [9, '9th'], [10, '10th'],
    [11, '11th'], [12, '12th'], [13, '13th'],
    [21, '21st'], [22, '22nd'], [23, '23rd'],
  ] as const)('formats place %i as %s', (place, label) => {
    expect(placeLabel(place)).toBe(label);
  });
});
