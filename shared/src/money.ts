import { z } from 'zod';
import { LIMITS } from './constants';

/** All monetary state and wire values use integer cents. */
export type Cents = number;
export const centsSchema = z.number().int().positive().safe();
export const bidCentsSchema = centsSchema.max(LIMITS.maxBidCents);

export function formatCents(cents: Cents): string {
  if (!Number.isSafeInteger(cents)) throw new RangeError('Money must be safe integer cents');
  const sign = cents < 0 ? '-' : '';
  const absolute = Math.abs(cents);
  const dollars = Math.floor(absolute / 100).toLocaleString('en-US');
  return `${sign}$${dollars}.${String(absolute % 100).padStart(2, '0')}`;
}

/** Typed input only: optional $, ungrouped digits and at most two decimals. No signs, commas, whitespace, exponent or rounding. */
export function parseDollarAmount(input: string): Cents | null {
  if (!/^\$?\d+(?:\.\d{1,2})?$/.test(input)) return null;
  const [whole, fraction = ''] = input.replace(/^\$/, '').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents >= LIMITS.minBidCents && cents <= LIMITS.maxBidCents ? cents : null;
}
