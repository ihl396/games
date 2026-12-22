import { expect } from 'vitest';
import type { PlacementScoring, TiebreakResult } from '../../../shared/src/index';
import type { ClosestInput } from '../contracts/scoring';

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** Every invocation checks deep immutability and repeatability, including error paths. */
export function pureCall<T, R>(input: T, operation: (input: T) => R): R {
  const before = structuredClone(input);
  deepFreeze(input);
  try {
    const result = operation(input);
    expect(operation(input)).toEqual(result);
    return result;
  } finally {
    expect(input).toEqual(before);
  }
}

export function priceInput(actualCents: number, amounts: readonly (number | null)[], rules: PlacementScoring = { exact: 200, places: [100, 60, 30] }): ClosestInput {
  const teamIds = amounts.map((_, index) => `team-${index + 1}`);
  const bids = amounts.flatMap((amountCents, index) => amountCents === null ? [] : [{ teamId: teamIds[index]!, amountCents }]).reverse();
  return { teamIds, bids, actualCents, rules };
}

export function tiebreak(groups: string[][], completedAt = 1): TiebreakResult {
  let rank = 1;
  const entries = groups.flatMap(group => {
    const tied = group.map(teamId => ({ teamId, rank, differenceCents: rank * 10 }));
    rank += group.length;
    return tied;
  });
  return { id: `result-${completedAt}`, questionId: `question-${completedAt}`, attempt: 1, scoreRevision: 0, place: 1, teamIds: groups.flat(), entries, completedAt };
}

export function seededRandom(initial: number): (max: number) => number {
  let seed = initial;
  return max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
}
