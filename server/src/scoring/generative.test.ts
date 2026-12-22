import { describe, expect, it } from 'vitest';
import type { PlacementScoring, TiebreakResult } from '../../../shared/src/index';
import type { HigherLowerInput } from '../contracts/scoring';
import { createScoring } from './index';
import { priceInput, pureCall, seededRandom } from './test-helpers';

const scoring = createScoring();
const seeds = [0x5eed1234, 0xdecafbad, 0x12345678];

function competitionRanks(entries: { rank: number }[], context: string): void {
  entries.forEach((entry, index) => {
    expect(Number.isInteger(entry.rank), context).toBe(true);
    expect(entry.rank, context).toBeGreaterThanOrEqual(1);
    expect(entry.rank, context).toBeLessThanOrEqual(index + 1);
    if (index === 0 || entry.rank !== entries[index - 1]!.rank) expect(entry.rank, context).toBe(index + 1);
  });
}

describe.each(seeds)('seeded scoring invariants (seed=%i)', seed => {
  it('checks payouts, outcomes, equal bids, competition ranks, stable order and all-over detection for 256 price fields', () => {
    const random = seededRandom(seed);
    for (let sample = 0; sample < 256; sample++) {
      const context = `seed=${seed} sample=${sample}`;
      const actual = 2 + random(99_999_999);
      const pool = [null, actual, actual - 1, actual + 1, 1, 100_000_000, 1 + random(actual)];
      const amounts = Array.from({ length: sample % 11 }, () => pool[random(pool.length)]!);
      const values = Array.from({ length: 4 }, () => random(1_000_001));
      const monotonic = sample % 2 === 0;
      if (monotonic) values.sort((a, b) => b - a);
      const rules: PlacementScoring = { exact: values[0]!, places: [values[1]!, values[2]!, values[3]!] };
      const input = priceInput(actual, amounts, rules);
      const results = pureCall(input, scoring.scoreClosest);
      expect(results.map(result => result.teamId), context).toEqual(input.teamIds);
      const qualifying = amounts.filter((amount): amount is number => amount !== null && amount <= actual);
      const ranked = results.flatMap(result => result.rank === null ? [] : [{ rank: result.rank }]).sort((a, b) => a.rank - b.rank);
      competitionRanks(ranked, context);

      results.forEach((result, index) => {
        const amount = amounts[index]!;
        expect(result.differenceCents, context).toBe(amount === null ? null : Math.abs(amount - actual));
        if (amount === null || amount > actual) {
          expect(result.points, context).toBe(0);
          expect(result.rank, context).toBeNull();
          expect(result.outcome, context).toBe(amount === null ? 'missing' : 'over');
        } else {
          const closerCount = qualifying.filter(other => other > amount).length;
          expect(result.rank, context).toBe(closerCount + 1);
          expect(result.outcome, context).toBe(amount === actual ? 'exact' : 'qualifying');
          expect(result.points, context).toBe(amount === actual ? rules.exact : rules.places[closerCount] ?? 0);
        }
        for (let otherIndex = index + 1; otherIndex < amounts.length; otherIndex++) {
          const otherAmount = amounts[otherIndex]!;
          const other = results[otherIndex]!;
          if (otherAmount === amount) {
            expect([result.points, result.rank, result.outcome, result.differenceCents], context)
              .toEqual([other.points, other.rank, other.outcome, other.differenceCents]);
          }
          // The schema permits non-monotonic tables; only monotonic rules promise this property.
          if (monotonic && amount !== null && otherAmount !== null && amount <= actual && otherAmount <= actual) {
            if (amount >= otherAmount) expect(result.points, context).toBeGreaterThanOrEqual(other.points);
            else expect(other.points, context).toBeGreaterThanOrEqual(result.points);
          }
        }
      });

      for (const rank of new Set(ranked.map(entry => entry.rank))) {
        const group = results.filter(result => result.rank === rank);
        const award = group[0]!.outcome === 'exact' ? rules.exact : rules.places[rank - 1] ?? 0;
        expect(group.reduce((sum, result) => sum + result.points, 0), context).toBe(group.length * award);
      }
      const submitted = amounts.filter((amount): amount is number => amount !== null);
      expect(pureCall(input, value => scoring.isAllOver(value.bids, value.actualCents)), context)
        .toBe(submitted.length > 0 && Math.min(...submitted) > actual);
      expect(pureCall({ ...input, bids: [...input.bids].reverse() }, scoring.scoreClosest), context).toEqual(results);

      const tied = pureCall(input, scoring.rankTiebreak);
      competitionRanks(tied, context);
      expect(new Set(tied.map(entry => entry.teamId)), context).toEqual(new Set(input.teamIds));
      tied.forEach((entry, index) => {
        const inputIndex = input.teamIds.indexOf(entry.teamId);
        const amount = amounts[inputIndex]!;
        const miss = amount === null ? Infinity : Math.abs(actual - amount);
        expect(entry.differenceCents, context).toBe(amount === null ? null : miss);
        const closer = amounts.filter(other => other !== null && Math.abs(actual - other) < miss).length;
        expect(entry.rank, context).toBe(closer + 1);
        const previous = tied[index - 1];
        if (previous) {
          expect(miss, context).toBeGreaterThanOrEqual(previous.differenceCents ?? Infinity);
          if (entry.differenceCents === previous.differenceCents) {
            expect(inputIndex, context).toBeGreaterThan(input.teamIds.indexOf(previous.teamId));
          }
        }
        expect(entry, context).not.toHaveProperty('points');
      });
    }
  });

  it('checks higher/lower awards for 256 fields and reverses correctness when the price comparison reverses', () => {
    const random = seededRandom(seed);
    for (let sample = 0; sample < 256; sample++) {
      const context = `seed=${seed} sample=${sample}`;
      const teamIds = Array.from({ length: sample % 11 }, (_, index) => `team-${index}`);
      const choices = teamIds.map(() => (['higher', 'lower', null] as const)[random(3)]!);
      const proposedPriceCents = 2 + random(10_000);
      const actualCents = proposedPriceCents + (sample % 2 === 0 ? 1 : -1);
      const input: HigherLowerInput = {
        teamIds, actualCents, proposedPriceCents, correctPoints: sample % 5 === 0 ? 0 : random(1_000_001),
        bids: choices.flatMap((choice, index) => choice === null ? [] : [{ teamId: teamIds[index]!, choice }]).reverse(),
      };
      const results = pureCall(input, scoring.scoreHigherLower);
      const reversed = pureCall({ ...input, actualCents: proposedPriceCents, proposedPriceCents: actualCents }, scoring.scoreHigherLower);
      expect(results.map(entry => entry.teamId), context).toEqual(teamIds);
      results.forEach((entry, index) => {
        expect(entry.rank, context).toBeNull();
        expect(entry.differenceCents, context).toBeNull();
        const choice = choices[index];
        const outcome = choice === null ? 'missing' : (choice === 'higher') === (actualCents > proposedPriceCents) ? 'correct' : 'incorrect';
        expect(entry.outcome, context).toBe(outcome);
        expect(entry.points, context).toBe(outcome === 'correct' ? input.correctPoints : 0);
        expect(entry.points + reversed[index]!.points, context).toBe(choice === null ? 0 : input.correctPoints);
      });
    }
  });

  it('agrees with exact BigInt totals or rejects overflow for 256 baskets', () => {
    const random = seededRandom(seed);
    for (let sample = 0; sample < 256; sample++) {
      const context = `seed=${seed} sample=${sample}`;
      const items = Array.from({ length: sample % 7 }, () => ({
        priceCents: sample % 3 === 0 ? Number.MAX_SAFE_INTEGER - random(1000) : 1 + random(100_000_000),
        quantity: 1 + random(sample % 3 === 0 ? 2 : 100),
      }));
      const exact = items.reduce((sum, item) => sum + BigInt(item.priceCents) * BigInt(item.quantity), 0n);
      if (exact > BigInt(Number.MAX_SAFE_INTEGER)) expect(() => pureCall(items, scoring.totalPrice), context).toThrow(RangeError);
      else expect(BigInt(pureCall(items, scoring.totalPrice)), context).toBe(exact);
    }
  });

  it('matches an independent chronological lexicographic order for 128 multi-stage leaderboards', () => {
    const random = seededRandom(seed);
    for (let sample = 0; sample < 128; sample++) {
      const context = `seed=${seed} sample=${sample}`;
      const teams = Array.from({ length: sample % 11 }, (_, index) => ({ teamId: `team-${index}`, totalPoints: random(3) * 100 - 100 }));
      const chronological: TiebreakResult[] = [];
      for (const points of new Set(teams.map(team => team.totalPoints))) {
        const teamIds = teams.filter(team => team.totalPoints === points).map(team => team.teamId);
        if (teamIds.length < 2) continue;
        for (let stage = 0; stage < 3; stage++) {
          // Generate relative competition ranks independently of the bidding implementation.
          const misses = teamIds.map(() => random(3));
          const entries = teamIds.map((teamId, index) => ({ teamId, differenceCents: misses[index]!, rank: 1 + misses.filter(miss => miss < misses[index]!).length }));
          chronological.push({ id: `result-${chronological.length}`, questionId: `question-${chronological.length}`, attempt: 1, scoreRevision: 0, place: 1, teamIds, entries, completedAt: chronological.length });
        }
      }
      const keys = new Map(teams.map(team => [team.teamId, [-team.totalPoints, ...chronological.map(result => result.entries.find(entry => entry.teamId === team.teamId)?.rank ?? 0)]]));
      const compare = (a: string, b: string): number => {
        const left = keys.get(a)!;
        const right = keys.get(b)!;
        for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return left[index]! < right[index]! ? -1 : 1;
        return 0;
      };
      const results = pureCall({ teams, tiebreakResults: [...chronological].reverse() }, scoring.rankLeaderboard);
      const expected = [...teams].sort((a, b) => compare(a.teamId, b.teamId)).map(team => ({
        ...team, rank: 1 + teams.filter(other => compare(other.teamId, team.teamId) < 0).length,
      }));
      expect(results, context).toEqual(expected);
      competitionRanks(results, context);

      // Once any earlier result separates a pair, the final order and ranks must retain it.
      const initial = pureCall({ teams, tiebreakResults: chronological.slice(0, 1) }, scoring.rankLeaderboard);
      for (const a of initial) for (const b of initial) {
        if (a.rank < b.rank) {
          expect(results.find(entry => entry.teamId === a.teamId)!.rank, context)
            .toBeLessThan(results.find(entry => entry.teamId === b.teamId)!.rank);
        }
      }
    }
  });
});
