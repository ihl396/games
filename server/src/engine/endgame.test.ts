import { describe, expect, it } from 'vitest';
import { ROUNDS } from '../../../shared/src/index';
import { createFinishedFixture, createLobbyFixture, createResultsFixture, createTiebreakFixture } from '../testing/fixtures';
import type { RoomState } from '../domain/room-state';
import { advanceToBidding, harness, revealAndScore, success } from './test-support';

function completed(): RoomState {
  const state = createFinishedFixture();
  state.phase = 'leaderboard'; state.finalStep = null;
  return state;
}

describe('endgame and boundary recovery', () => {
  it('rejects score overflow and roster changes that would move a live tiebreak out of its prize place', () => {
    const h = harness(createLobbyFixture());
    success(h.host({ type: 'settings.update', patch: { maxTeams: 7 } }));
    advanceToBidding(h); revealAndScore(h);
    for (const [index, team] of Object.values(h.state.teams).entries()) success(h.host({ type: 'score.adjust', teamId: team.id, deltaPoints: index < 2 ? 1 : index < 4 ? -10 : -20, reason: 'Negative scores are permitted' }));
    expect(h.host({ type: 'score.adjust', teamId: 'team-1', deltaPoints: Number.MAX_SAFE_INTEGER, reason: 'Overflow' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    success(h.host({ type: 'tiebreaker.start', place: 3 }));
    expect(h.host({ type: 'team.create', name: 'Would displace prize tie' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    success(h.host({ type: 'question.invalidate', replaceWithBackup: false }));
    success(h.host({ type: 'team.create', name: 'Now allowed' }));
  });

  it('refuses to begin a question without any live teams after host roster removal', () => {
    const h = harness(createLobbyFixture());
    success(h.host({ type: 'game.start' }));
    for (const player of Object.values(h.state.players)) success(h.host({ type: 'player.remove', playerId: player.id }));
    for (const team of Object.values(h.state.teams)) success(h.host({ type: 'team.delete', teamId: team.id }));
    expect(h.host({ type: 'round.begin' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    success(h.host({ type: 'team.create', name: 'Replacement team' }));
    success(h.host({ type: 'round.begin' }));
    advanceToBidding(h); revealAndScore(h);
    expect(h.state.history[0]!.results).toHaveLength(1);
  });

  it('skips empty prize ranks when starting a final with unresolved ties', () => {
    const h = harness(completed());
    for (const team of Object.values(h.state.teams)) success(h.host({ type: 'score.adjust', teamId: team.id, deltaPoints: -team.totalPoints, reason: 'Equal scores' }));
    success(h.host({ type: 'final.start' }));
    success(h.host({ type: 'final.next' }));
    expect(h.state.finalStep).toBe('first');
    success(h.host({ type: 'final.next' })); expect(h.state.finalStep).toBe('awards');
    success(h.host({ type: 'final.next' })); expect(h.state.finalStep).toBe('standings');
    success(h.host({ type: 'game.end' }));
    expect(h.state.phase).toBe('ended');
  });

  it('allows a tiebreak spanning prize places, then repeats only the subgroup still level', () => {
    const h = harness(completed());
    for (const [index, team] of Object.values(h.state.teams).entries()) success(h.host({ type: 'score.adjust', teamId: team.id, deltaPoints: (index < 3 ? 100 : 0) - team.totalPoints, reason: 'Tie fixture' }));
    success(h.host({ type: 'tiebreaker.start', place: 2 }));
    expect(h.state.activeQuestion!.eligibleTeamIds).toEqual(['team-1', 'team-2', 'team-3']);
    advanceToBidding(h);
    const price = h.state.lineup.tiebreakers.find(question => question.id === h.state.activeQuestion!.questionId)!.product.priceCents;
    success(h.player('player-1', { type: 'bid.submit', value: { kind: 'price', amountCents: price } }));
    success(h.player('player-5', { type: 'bid.submit', value: { kind: 'price', amountCents: price + 100 } }));
    success(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: price - 100 } }));
    revealAndScore(h);
    expect(h.state.history.at(-1)!.leaderboardAfter.slice(0, 3).map(entry => entry.rank)).toEqual([1, 2, 2]);
    success(h.host({ type: 'tiebreaker.start', place: 3 }));
    expect(h.state.activeQuestion!.eligibleTeamIds).toEqual(['team-2', 'team-3']);
    advanceToBidding(h);
    const secondPrice = h.state.lineup.tiebreakers.find(question => question.id === h.state.activeQuestion!.questionId)!.product.priceCents;
    success(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: secondPrice + 500 } }));
    revealAndScore(h);
    expect(h.state.history.at(-1)!.leaderboardAfter.slice(0, 3).map(entry => [entry.teamId, entry.rank])).toEqual([['team-1', 1], ['team-3', 2], ['team-2', 3]]);
    expect(h.state.scoreLedger.filter(event => event.source.kind === 'question')).toHaveLength(17 * 6);
  });

  it('handles missing tiebreak bids and pool exhaustion without a rebid', () => {
    const h = harness(completed());
    success(h.host({ type: 'score.adjust', teamId: 'team-3', deltaPoints: 0, reason: 'Clear old tiebreak' }));
    for (let index = 0; index < 4; index++) {
      success(h.host({ type: 'tiebreaker.start', place: 3 }));
      advanceToBidding(h);
      success(h.host({ type: 'bidding.close' }));
      expect(h.state.activeQuestion!.currentAttempt.allOver).toBe(false);
      expect(h.host({ type: 'rebid.start' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
      revealAndScore(h);
      expect(h.state.tiebreakResults.at(-1)!.entries.map(entry => entry.rank)).toEqual([1, 1]);
    }
    expect(h.host({ type: 'tiebreaker.start', place: 3 })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    success(h.host({ type: 'final.start' }));
  }, 20000);

  it('voids a completed tiebreak and clears every prior ordering without changing points', () => {
    const h = harness(completed());
    const totals = Object.values(h.state.teams).map(team => team.totalPoints);
    const revision = h.state.scoreRevision;
    success(h.host({ type: 'question.invalidate', replaceWithBackup: true }));
    expect(h.state.history.at(-1)!.invalidated).toBe(true);
    expect(h.state.scoreRevision).toBe(revision + 1);
    expect(h.state.tiebreakResults).toEqual([]);
    expect(Object.values(h.state.teams).map(team => team.totalPoints)).toEqual(totals);
    expect(h.engine.getLegalHostCommandTypes(h.state)).not.toContain('game.next');
    success(h.host({ type: 'tiebreaker.start', place: 3 }));
    expect(h.state.activeQuestion!.questionId).toBe(h.state.lineup.tiebreakers[1]!.id);
  });

  it('can invalidate an in-flight tiebreak, preserving the official cursor and excluding the used product', () => {
    const h = harness(createTiebreakFixture());
    const used = h.state.activeQuestion!.questionId;
    expect(h.host({ type: 'score.adjust', teamId: 'team-3', deltaPoints: 10, reason: 'During tiebreak' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    success(h.host({ type: 'question.invalidate', replaceWithBackup: false }));
    expect(h.state.activeQuestion).toBeNull();
    expect(h.state.history.at(-1)).toMatchObject({ questionId: used, invalidated: true });
    success(h.host({ type: 'score.adjust', teamId: 'team-3', deltaPoints: 10, reason: 'Correction' }));
    success(h.host({ type: 'final.start' }));
  });

  it('permits a mid-game tiebreak and clears its ordering on the next score commit', () => {
    const h = harness(createResultsFixture());
    expect(h.host({ type: 'final.start' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    success(h.host({ type: 'tiebreaker.start', place: 3 }));
    advanceToBidding(h);
    success(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: 1 } }));
    revealAndScore(h);
    expect(h.state.tiebreakResults).toHaveLength(1);
    success(h.host({ type: 'game.next' }));
    expect(h.state.activeQuestion!.questionId).toBe('test-question-single-2');
    advanceToBidding(h); revealAndScore(h);
    expect(h.state.tiebreakResults).toEqual([]);
  });

  it('keeps a pending replacement slot when a tiebreak is played between invalidation and game.next', () => {
    const h = harness(createResultsFixture());
    success(h.host({ type: 'question.invalidate', replaceWithBackup: true }));
    success(h.host({ type: 'tiebreaker.start', place: 1 }));
    advanceToBidding(h); revealAndScore(h);
    success(h.host({ type: 'game.next' }));
    expect(h.state.activeQuestion!.questionId).toBe('test-question-backup-single');
  });

  it('advances over fully invalidated rounds and implements choice bidding with no all-over path', () => {
    const h = harness(createLobbyFixture());
    success(h.host({ type: 'game.start' })); success(h.host({ type: 'round.begin' }));
    for (let index = 0; index < ROUNDS[0].count + ROUNDS[1].count; index++) {
      success(h.host({ type: 'question.invalidate', replaceWithBackup: false }));
      success(h.host({ type: 'game.next' }));
      if (h.state.phase === 'round_intro') success(h.host({ type: 'round.begin' }));
    }
    expect(h.state.cursor).toEqual({ roundIndex: 2, questionIndex: 0 });
    advanceToBidding(h);
    expect(h.player('player-1', { type: 'bid.submit', value: { kind: 'price', amountCents: 100 } })).toMatchObject({ ok: false, error: { code: 'INVALID_BID' } });
    success(h.player('player-2', { type: 'suggestion.set', value: { kind: 'choice', choice: 'lower' } }));
    success(h.player('player-1', { type: 'bid.submit', value: { kind: 'choice', choice: 'lower' } }));
    success(h.player('player-5', { type: 'bid.submit', value: { kind: 'choice', choice: 'higher' } }));
    success(h.host({ type: 'bidding.close' }));
    expect(h.state.activeQuestion!.currentAttempt.allOver).toBe(false);
    expect(h.host({ type: 'rebid.start' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    revealAndScore(h);
    expect(h.state.history.at(-1)!.results.map(result => result.points)).toEqual([50, 0, 0, 0, 0, 0]);
    success(h.host({ type: 'game.reset', keepRoster: true }));
    expect(h.state.lineup.rounds.map(round => round.questions.length)).toEqual(ROUNDS.map(round => round.count));
  });
});
