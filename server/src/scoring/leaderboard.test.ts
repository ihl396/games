import { describe, expect, it } from 'vitest';
import type { TiebreakResult } from '../../../shared/src/index';
import { createScoring } from './index';
import { pureCall, tiebreak } from './test-helpers';

const { rankLeaderboard } = createScoring();

function leaderboard(teams: [string, number][], tiebreakResults: TiebreakResult[] = []) {
  return pureCall({ teams: teams.map(([teamId, totalPoints]) => ({ teamId, totalPoints })), tiebreakResults }, rankLeaderboard);
}

describe('leaderboard competition ranking', () => {
  it('sorts points descending, shares ranks, skips places and keeps input order for ties', () => {
    expect(leaderboard([['d', 0], ['b', 200], ['c', 100], ['a', 200], ['e', 100], ['f', -50]])).toEqual([
      { teamId: 'b', totalPoints: 200, rank: 1 }, { teamId: 'a', totalPoints: 200, rank: 1 },
      { teamId: 'c', totalPoints: 100, rank: 3 }, { teamId: 'e', totalPoints: 100, rank: 3 },
      { teamId: 'd', totalPoints: 0, rank: 5 }, { teamId: 'f', totalPoints: -50, rank: 6 },
    ]);
  });
  it('handles no teams, one team, negative scores and extreme safe integer points', () => {
    expect(leaderboard([])).toEqual([]);
    expect(leaderboard([['a', -10]])).toEqual([{ teamId: 'a', totalPoints: -10, rank: 1 }]);
    expect(leaderboard([['a', Number.MIN_SAFE_INTEGER], ['b', Number.MAX_SAFE_INTEGER]])).toEqual([
      { teamId: 'b', totalPoints: Number.MAX_SAFE_INTEGER, rank: 1 }, { teamId: 'a', totalPoints: Number.MIN_SAFE_INTEGER, rank: 2 },
    ]);
  });
  it('keeps ten equal teams stable', () => {
    const teams: [string, number][] = Array.from({ length: 10 }, (_, index) => [`team-${10 - index}`, 0]);
    expect(leaderboard(teams)).toEqual(teams.map(([teamId, totalPoints]) => ({ teamId, totalPoints, rank: 1 })));
  });
  it('resolves a three-way tie with two successive tiebreakers in chronological order', () => {
    const first = tiebreak([['a', 'b'], ['c']], 10);
    const second = tiebreak([['b'], ['a']], 20);
    expect(leaderboard([['a', 100], ['c', 100], ['b', 100], ['d', 0]], [second, first])).toEqual([
      { teamId: 'b', totalPoints: 100, rank: 1 }, { teamId: 'a', totalPoints: 100, rank: 2 },
      { teamId: 'c', totalPoints: 100, rank: 3 }, { teamId: 'd', totalPoints: 0, rank: 4 },
    ]);
  });
  it('leaves two of three still tied with competition ranks', () => {
    expect(leaderboard([['a', 100], ['c', 100], ['b', 100], ['d', 0]], [tiebreak([['b', 'a'], ['c']])])).toEqual([
      { teamId: 'a', totalPoints: 100, rank: 1 }, { teamId: 'b', totalPoints: 100, rank: 1 },
      { teamId: 'c', totalPoints: 100, rank: 3 }, { teamId: 'd', totalPoints: 0, rank: 4 },
    ]);
  });
  it('also preserves unresolved ties behind the winner', () => {
    expect(leaderboard([['a', 100], ['c', 100], ['b', 100]], [tiebreak([['b'], ['a', 'c']])])).toEqual([
      { teamId: 'b', totalPoints: 100, rank: 1 }, { teamId: 'a', totalPoints: 100, rank: 2 }, { teamId: 'c', totalPoints: 100, rank: 2 },
    ]);
  });
  it('never reverses an earlier separation, even if a later result covers the whole original group', () => {
    const first = tiebreak([['a'], ['b', 'c']], 10);
    const second = tiebreak([['c'], ['b'], ['a']], 20);
    const third = tiebreak([['b'], ['a'], ['c']], 30);
    expect(leaderboard([['b', 100], ['c', 100], ['a', 100]], [third, first, second])).toEqual([
      { teamId: 'a', totalPoints: 100, rank: 1 }, { teamId: 'c', totalPoints: 100, rank: 2 }, { teamId: 'b', totalPoints: 100, rank: 3 },
    ]);
  });
  it('refines multiple still-tied subgroups without interleaving them', () => {
    const first = tiebreak([['a', 'b'], ['c', 'd']], 10);
    const second = tiebreak([['d'], ['b'], ['c'], ['a']], 20);
    expect(leaderboard([['a', 100], ['b', 100], ['c', 100], ['d', 100]], [second, first]).map(entry => [entry.teamId, entry.rank]))
      .toEqual([['b', 1], ['a', 2], ['d', 3], ['c', 4]]);
  });
  it('ignores a result between teams no longer level on points', () => {
    expect(leaderboard([['a', 50], ['b', 100], ['c', 50]], [tiebreak([['a'], ['b']])])).toEqual([
      { teamId: 'b', totalPoints: 100, rank: 1 }, { teamId: 'a', totalPoints: 50, rank: 2 }, { teamId: 'c', totalPoints: 50, rank: 2 },
    ]);
  });
  it('uses the current subgroup rank rather than the historical prize place', () => {
    const result = { ...tiebreak([['b'], ['a']]), place: 3 as const };
    expect(leaderboard([['a', 50], ['b', 50]], [result]).map(entry => [entry.teamId, entry.rank])).toEqual([['b', 1], ['a', 2]]);
  });
  it('keeps the chronological input order when timestamps are equal', () => {
    const first = tiebreak([['a'], ['b']], 10);
    const second = { ...tiebreak([['b'], ['a']], 10), id: 'another-result' };
    expect(leaderboard([['b', 50], ['a', 50]], [first, second]).map(entry => entry.teamId)).toEqual(['a', 'b']);
    expect(leaderboard([['b', 50], ['a', 50]], [second, first]).map(entry => entry.teamId)).toEqual(['b', 'a']);
  });
  it('uses recorded relative ranks, not entry order or a second comparison of misses', () => {
    const result = tiebreak([['b'], ['a', 'c']]);
    result.entries.reverse();
    result.entries.forEach(entry => { entry.differenceCents = null; });
    expect(leaderboard([['c', 50], ['a', 50], ['b', 50]], [result]).map(entry => [entry.teamId, entry.rank])).toEqual([['b', 1], ['c', 2], ['a', 2]]);
  });
  it('keeps all missing tiebreak bids tied and lets a subsequent submission separate them', () => {
    const { rankTiebreak } = createScoring();
    const first = tiebreak([['a', 'b', 'c']], 1);
    first.entries = pureCall({ teamIds: first.teamIds, bids: [], actualCents: 1000 }, rankTiebreak);
    const second = tiebreak([['a', 'b', 'c']], 2);
    second.entries = pureCall({ teamIds: second.teamIds, bids: [{ teamId: 'b', amountCents: 1100 }], actualCents: 1000 }, rankTiebreak);
    expect(leaderboard([['a', 50], ['b', 50], ['c', 50]], [first, second])).toEqual([
      { teamId: 'b', totalPoints: 50, rank: 1 }, { teamId: 'a', totalPoints: 50, rank: 2 }, { teamId: 'c', totalPoints: 50, rank: 2 },
    ]);
  });
  it('does not invent a position for a team absent from a partial result', () => {
    expect(leaderboard([['a', 50], ['b', 50], ['c', 50]], [tiebreak([['b'], ['a']])]).map(entry => [entry.teamId, entry.rank])).toEqual([['a', 1], ['b', 1], ['c', 1]]);
  });
});
