import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_SETTINGS } from '../../../shared/src/index';
import type { TeamQuestionResult } from '../../../shared/src/index';
import type { HigherLowerInput } from '../contracts/scoring';
import { createScoring } from './index';
import { deepFreeze, priceInput, pureCall } from './test-helpers';

const scoring = createScoring();
type ExpectedScore = [points: number, rank: number | null, outcome: TeamQuestionResult['outcome'], differenceCents: number | null];

function expectScores(actualCents: number, bids: (number | null)[], expected: ExpectedScore[]): void {
  const input = priceInput(actualCents, bids);
  expect(pureCall(input, scoring.scoreClosest)).toEqual(expected.map(([points, rank, outcome, differenceCents], index) => ({
    teamId: input.teamIds[index], points, rank, outcome, differenceCents,
  })));
}

describe('closest without going over', () => {
  it('Actual $24.99. Bids 2499, 2400, 2400, 2000, 2500, none → 200, 60, 60, 0, 0 (over), 0.', () => {
    expectScores(2499, [2499, 2400, 2400, 2000, 2500, null], [
      [200, 1, 'exact', 0], [60, 2, 'qualifying', 99], [60, 2, 'qualifying', 99],
      [0, 4, 'qualifying', 499], [0, null, 'over', 1], [0, null, 'missing', null],
    ]);
  });
  it('Actual $10.00. Bids 900, 900, 800, 700 → 100, 100, 30, 0.', () => {
    expectScores(1000, [900, 900, 800, 700], [
      [100, 1, 'qualifying', 100], [100, 1, 'qualifying', 100], [30, 3, 'qualifying', 200], [0, 4, 'qualifying', 300],
    ]);
  });
  it('pays two exact bids and skips second place', () => {
    expectScores(1000, [1000, 900, 1000, 800], [
      [200, 1, 'exact', 0], [30, 3, 'qualifying', 100], [200, 1, 'exact', 0], [0, 4, 'qualifying', 200],
    ]);
  });
  it('preserves ties behind an exact bid', () => {
    expectScores(1000, [800, 900, 1000, 900, 800], [
      [0, 4, 'qualifying', 200], [60, 2, 'qualifying', 100], [200, 1, 'exact', 0],
      [60, 2, 'qualifying', 100], [0, 4, 'qualifying', 200],
    ]);
  });
  it('a three-way tie for first puts the next team fourth with no points', () => {
    expectScores(1000, [900, 800, 900, 900], [
      [100, 1, 'qualifying', 100], [0, 4, 'qualifying', 200], [100, 1, 'qualifying', 100], [100, 1, 'qualifying', 100],
    ]);
  });
  it('pays every team tied for third', () => {
    expectScores(1000, [900, 800, 700, 700, 600], [
      [100, 1, 'qualifying', 100], [60, 2, 'qualifying', 200], [30, 3, 'qualifying', 300],
      [30, 3, 'qualifying', 300], [0, 5, 'qualifying', 400],
    ]);
  });
  it('gives no rank or points when every bid is over', () => {
    expectScores(1000, [1001, 1100, 1001], [[0, null, 'over', 1], [0, null, 'over', 100], [0, null, 'over', 1]]);
  });
  it('includes every missing team and handles no teams', () => {
    expectScores(1000, [null, null], [[0, null, 'missing', null], [0, null, 'missing', null]]);
    expectScores(1000, [], []);
  });
  it.each<[number | null, ExpectedScore]>([
    [1000, [200, 1, 'exact', 0]], [999, [100, 1, 'qualifying', 1]],
    [1001, [0, null, 'over', 1]], [null, [0, null, 'missing', null]],
  ])('handles a single team bidding %s', (bid, expected) => expectScores(1000, [bid], [expected]));
  it('handles ten teams in input order, independently of submission order', () => {
    expectScores(1000, [null, 1001, 800, 1000, 700, 900, 600, 500, 400, 300], [
      [0, null, 'missing', null], [0, null, 'over', 1], [30, 3, 'qualifying', 200], [200, 1, 'exact', 0],
      [0, 4, 'qualifying', 300], [60, 2, 'qualifying', 100], [0, 5, 'qualifying', 400],
      [0, 6, 'qualifying', 500], [0, 7, 'qualifying', 600], [0, 8, 'qualifying', 700],
    ]);
  });
  it.each([
    { rules: DEFAULT_GAME_SETTINGS.scoring.showcase, expected: [600, 180, 90, 0, 0, 0] },
    { rules: { exact: 17, places: [13, 7, 2] as [number, number, number] }, expected: [17, 7, 2, 0, 0, 0] },
    { rules: { exact: 0, places: [0, 0, 0] as [number, number, number] }, expected: [0, 0, 0, 0, 0, 0] },
    { rules: { exact: 0, places: [9, 0, 20] as [number, number, number] }, expected: [0, 0, 20, 0, 0, 0] },
  ])('uses custom rules literally, including zero and non-monotonic awards: $rules', ({ rules, expected }) => {
    const input = priceInput(1000, [1000, 900, 800, 700, 1001, null], structuredClone(rules));
    const results = pureCall(input, scoring.scoreClosest);
    expect(results.map(result => result.points)).toEqual(expected);
    expect(results.map(result => result.rank)).toEqual([1, 2, 3, 4, null, null]);
    expect(results.map(result => result.outcome)).toEqual(['exact', 'qualifying', 'qualifying', 'qualifying', 'over', 'missing']);
  });
  it('keeps exact integer misses at the cent and safe integer boundaries', () => {
    expectScores(1, [1, 2], [[200, 1, 'exact', 0], [0, null, 'over', 1]]);
    expectScores(100_000_000, [1, 100_000_000], [[60, 2, 'qualifying', 99_999_999], [200, 1, 'exact', 0]]);
    expectScores(Number.MAX_SAFE_INTEGER, [1], [[100, 1, 'qualifying', Number.MAX_SAFE_INTEGER - 1]]);
  });
});

describe('higher/lower', () => {
  it.each([1, 999, 1001, Number.MAX_SAFE_INTEGER])('compares actual %i to proposed 1000', actualCents => {
    const input: HigherLowerInput = { teamIds: ['missing', 'higher', 'lower', 'also-higher'], bids: [
      { teamId: 'lower', choice: 'lower' }, { teamId: 'also-higher', choice: 'higher' }, { teamId: 'higher', choice: 'higher' },
    ], actualCents, proposedPriceCents: 1000, correctPoints: 50 };
    const higher = actualCents > 1000;
    expect(pureCall(input, scoring.scoreHigherLower)).toEqual([
      { teamId: 'missing', points: 0, rank: null, differenceCents: null, outcome: 'missing' },
      { teamId: 'higher', points: higher ? 50 : 0, rank: null, differenceCents: null, outcome: higher ? 'correct' : 'incorrect' },
      { teamId: 'lower', points: higher ? 0 : 50, rank: null, differenceCents: null, outcome: higher ? 'incorrect' : 'correct' },
      { teamId: 'also-higher', points: higher ? 50 : 0, rank: null, differenceCents: null, outcome: higher ? 'correct' : 'incorrect' },
    ]);
  });
  it.each([0, 7, 1_000_000])('uses custom correct points %i without changing outcomes', correctPoints => {
    const input: HigherLowerInput = { teamIds: ['a', 'b', 'c'], bids: [{ teamId: 'a', choice: 'higher' }, { teamId: 'b', choice: 'lower' }], actualCents: 2, proposedPriceCents: 1, correctPoints };
    expect(pureCall(input, scoring.scoreHigherLower).map(result => [result.points, result.outcome])).toEqual([[correctPoints, 'correct'], [0, 'incorrect'], [0, 'missing']]);
  });
  it('handles an empty roster and no submissions', () => {
    const input: HigherLowerInput = { teamIds: [], bids: [], actualCents: 1, proposedPriceCents: 2, correctPoints: 50 };
    expect(pureCall(input, scoring.scoreHigherLower)).toEqual([]);
    expect(pureCall({ ...input, teamIds: ['a'] }, scoring.scoreHigherLower)).toEqual([{ teamId: 'a', points: 0, rank: null, differenceCents: null, outcome: 'missing' }]);
  });
  it('rejects an equal actual and proposed price even with no bids', () => {
    expect(() => pureCall({ teamIds: ['a'], bids: [], actualCents: 100, proposedPriceCents: 100, correctPoints: 50 }, scoring.scoreHigherLower)).toThrow(RangeError);
  });
});

describe('tiebreak bidding', () => {
  it('sorts absolute misses, allows over, ties symmetrically and puts missing bids last', () => {
    const input = priceInput(1000, [null, 1100, 900, 1000, 800, null, 1001, 1100]);
    expect(pureCall(input, scoring.rankTiebreak)).toEqual([
      { teamId: 'team-4', rank: 1, differenceCents: 0 }, { teamId: 'team-7', rank: 2, differenceCents: 1 },
      { teamId: 'team-2', rank: 3, differenceCents: 100 }, { teamId: 'team-3', rank: 3, differenceCents: 100 },
      { teamId: 'team-8', rank: 3, differenceCents: 100 }, { teamId: 'team-5', rank: 6, differenceCents: 200 },
      { teamId: 'team-1', rank: 7, differenceCents: null }, { teamId: 'team-6', rank: 7, differenceCents: null },
    ]);
  });
  it.each(([[], [null], [null, null], [1000], [1001], [1000, 1000]] as (number | null)[][]).map(amounts => ({ amounts })))('handles empty, single and entirely tied groups: $amounts', ({ amounts }) => {
    const input = priceInput(1000, amounts);
    expect(pureCall(input, scoring.rankTiebreak)).toEqual(amounts.map((amount, index) => ({ teamId: input.teamIds[index], rank: 1, differenceCents: amount === null ? null : Math.abs(amount - 1000) })));
  });
  it('puts a missing bid behind even the largest safe miss', () => {
    const input = priceInput(Number.MAX_SAFE_INTEGER, [null, 1]);
    expect(pureCall(input, scoring.rankTiebreak)).toEqual([
      { teamId: 'team-2', rank: 1, differenceCents: Number.MAX_SAFE_INTEGER - 1 }, { teamId: 'team-1', rank: 2, differenceCents: null },
    ]);
  });
});

describe('all-over detection', () => {
  it.each([
    { amounts: [], expected: false }, { amounts: [null, null], expected: false },
    { amounts: [1001], expected: true }, { amounts: [1001, 1100, null], expected: true },
    { amounts: [1000, 1001], expected: false }, { amounts: [999, 1001], expected: false },
    { amounts: [1], expected: false },
  ])('$amounts => $expected', ({ amounts, expected }) => {
    const input = priceInput(1000, amounts);
    expect(pureCall(input, value => scoring.isAllOver(value.bids, value.actualCents))).toBe(expected);
  });
});

describe('cart and showcase totals', () => {
  it.each([
    { items: [], expected: 0 }, { items: [{ priceCents: 1, quantity: 1 }], expected: 1 },
    { items: [{ priceCents: 2499, quantity: 3 }, { priceCents: 100, quantity: 7 }], expected: 8197 },
    { items: [{ priceCents: Number.MAX_SAFE_INTEGER, quantity: 1 }], expected: Number.MAX_SAFE_INTEGER },
    { items: [{ priceCents: 1, quantity: Number.MAX_SAFE_INTEGER }], expected: Number.MAX_SAFE_INTEGER },
    { items: [{ priceCents: 3, quantity: 3_002_399_751_580_330 }, { priceCents: 1, quantity: 1 }], expected: Number.MAX_SAFE_INTEGER },
  ])('sums exact integer cents: $items', ({ items, expected }) => expect(pureCall(items, scoring.totalPrice)).toBe(expected));
  it.each([
    [{ priceCents: Number.MAX_SAFE_INTEGER, quantity: 2 }],
    [{ priceCents: Number.MAX_SAFE_INTEGER, quantity: 1 }, { priceCents: 1, quantity: 1 }],
    [{ priceCents: Number.MAX_SAFE_INTEGER - 1, quantity: 1 }, { priceCents: 3, quantity: 1 }],
  ].map(items => ({ items })))('rejects an unsafe product or cumulative total: $items', ({ items }) => {
    expect(() => pureCall(items, scoring.totalPrice)).toThrow(/safe integer cents/);
  });
  it.each([0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid quantity %s even if multiplication could look integral', quantity => {
    expect(() => pureCall([{ priceCents: 2, quantity }], scoring.totalPrice)).toThrow(RangeError);
  });
  it.each([0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])('rejects invalid price %s', priceCents => {
    expect(() => pureCall([{ priceCents, quantity: 2 }], scoring.totalPrice)).toThrow(RangeError);
  });
});

it('returns independent results and works without a bound receiver or factory state', () => {
  const input = deepFreeze(priceInput(1000, [900, 1000]));
  const { scoreClosest } = scoring;
  const expected = scoreClosest(input);
  const changed = scoreClosest(input);
  changed[0]!.points = -999;
  changed.reverse();
  expect(scoreClosest(input)).toEqual(expected);
  expect(createScoring().scoreClosest(input)).toEqual(expected);
});
