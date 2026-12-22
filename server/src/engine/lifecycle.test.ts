import { describe, expect, it, vi } from 'vitest';
import { createAllOverFixture, createBiddingFixture, createCartRevealFixture, createFinishedFixture, createLobbyFixture, createResultsFixture, createTiebreakFixture } from '../testing/fixtures';
import { createEngine } from './index';
import { referenceScoring } from './reference-scoring';
import { advanceToBidding, checked, harness, revealAndScore, success } from './test-support';

describe('bidding and countdowns', () => {
  it('enforces captain, type, lock, pause, and exact deadline plus grace boundaries', () => {
    const h = harness(createBiddingFixture());
    expect(h.player('player-2', { type: 'bid.submit', value: { kind: 'price', amountCents: 999 } })).toMatchObject({ ok: false, error: { code: 'NOT_CAPTAIN' } });
    expect(h.player('player-9', { type: 'bid.submit', value: { kind: 'choice', choice: 'lower' } })).toMatchObject({ ok: false, error: { code: 'INVALID_BID' } });
    expect(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: 0 } })).toMatchObject({ ok: false, error: { code: 'INVALID_BID' } });
    expect(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: 100000001 } })).toMatchObject({ ok: false, error: { code: 'INVALID_BID' } });
    expect(success(h.player('player-1', { type: 'bid.submit', value: { kind: 'price', amountCents: 900 } })).changed).toBe(false);
    expect(h.player('player-1', { type: 'bid.submit', value: { kind: 'price', amountCents: 901 } })).toMatchObject({ ok: false, error: { code: 'ALREADY_LOCKED' } });
    success(h.host({ type: 'timer.pause' }));
    expect(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: 1 } })).toMatchObject({ ok: false, error: { code: 'PAUSED' } });
    expect(h.player('player-10', { type: 'suggestion.set', value: { kind: 'price', amountCents: 1 } })).toMatchObject({ ok: false, error: { code: 'PAUSED' } });
    success(h.host({ type: 'timer.resume' }));
    const timer = h.state.activeQuestion!.timer;
    if (timer.status !== 'running') throw new Error('Expected running timer');
    h.clock.advance(timer.deadlineAt + h.state.settings.bidGraceMs - h.clock.context().now - 1);
    success(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: 100000000 } }));
    expect(h.player('player-13', { type: 'bid.submit', value: { kind: 'price', amountCents: 1 } })).toMatchObject({ ok: false, error: { code: 'BIDDING_CLOSED' } });
    expect(h.player('player-14', { type: 'suggestion.set', value: { kind: 'price', amountCents: 1 } })).toMatchObject({ ok: false, error: { code: 'BIDDING_CLOSED' } });
  });

  it('replaces team-private suggestions and preserves locked bids when reopening', () => {
    const h = harness(createBiddingFixture());
    const suggestion = { type: 'suggestion.set', value: { kind: 'price', amountCents: 1200 } } as const;
    const result = success(h.player('player-2', suggestion));
    expect(result.notices[0]!.audience).toEqual({ kind: 'team', teamId: 'team-1' });
    expect(success(h.player('player-2', suggestion)).changed).toBe(false);
    success(h.player('player-2', { type: 'suggestion.set', value: { kind: 'price', amountCents: 1234 } }));
    expect(h.state.activeQuestion!.currentAttempt.suggestions['team-1']!['player-2']!.value).toEqual({ kind: 'price', amountCents: 1234 });
    success(h.host({ type: 'bidding.close' }));
    expect(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } })).toMatchObject({ ok: false, error: { code: 'BIDDING_CLOSED' } });
    success(h.host({ type: 'bidding.reopen', seconds: 7 }));
    expect(h.state.activeQuestion!.timer.durationMs).toBe(7000);
    expect(Object.keys(h.state.activeQuestion!.currentAttempt.lockedBids)).toHaveLength(2);
    success(h.host({ type: 'bid.unlock', teamId: 'team-1' }));
    success(h.player('player-1', { type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } }));
    success(h.player('player-9', { type: 'bid.submit', value: { kind: 'price', amountCents: 999 } }));
    revealAndScore(h);
    expect(h.state.teams['team-1']!.totalPoints).toBe(200);
  });

  it('extends running/paused timers, ignores stale and early expiries, and restores using last save', () => {
    const h = harness(createBiddingFixture());
    const original = h.state.activeQuestion!;
    if (original.timer.status !== 'running') throw new Error('Expected running timer');
    const expiry = { type: 'countdown.expired', questionId: original.questionId, attempt: original.attempt, deadlineAt: original.timer.deadlineAt } as const;
    expect(success(h.system(expiry)).changed).toBe(false);
    success(h.host({ type: 'timer.extend' }));
    expect(h.state.activeQuestion!.timer).toMatchObject({ durationMs: 45000, deadlineAt: original.timer.deadlineAt + 15000 });
    expect(success(h.system(expiry)).changed).toBe(false);
    const beforeRestore = h.state;
    const running = beforeRestore.activeQuestion!.timer;
    if (running.status !== 'running') throw new Error('Expected running timer');
    h.clock.advance(900000);
    success(h.system({ type: 'room.restored' }));
    expect(h.state.activeQuestion!.timer).toEqual({ status: 'paused', durationMs: running.durationMs, remainingMs: running.deadlineAt - beforeRestore.lastSavedAt });
    expect(success(h.system({ type: 'room.restored' })).changed).toBe(false);
    const remaining = running.deadlineAt - beforeRestore.lastSavedAt;
    success(h.host({ type: 'timer.extend', seconds: 2 }));
    expect(h.state.activeQuestion!.timer).toMatchObject({ remainingMs: remaining + 2000 });
    success(h.host({ type: 'timer.resume' }));
    const resumed = h.state.activeQuestion!;
    if (resumed.timer.status !== 'running') throw new Error('Expected running timer');
    const current = { ...expiry, deadlineAt: resumed.timer.deadlineAt };
    h.clock.advance(resumed.timer.deadlineAt + h.state.settings.bidGraceMs - h.clock.context().now);
    expect(success(h.system({ ...current, questionId: 'wrong' })).changed).toBe(false);
    expect(success(h.system({ ...current, attempt: 2 })).changed).toBe(false);
    const closed = success(h.system(current));
    expect(closed.notices.map(notice => notice.event.type)).toEqual(['bidding.closed']);
    expect(h.state.activeQuestion!.stage).toBe('closed');
    expect(success(h.system(current)).changed).toBe(false);
  });

  it('clamps a restored countdown whose saved deadline already passed to zero', () => {
    const state = createBiddingFixture();
    if (state.activeQuestion!.timer.status === 'running') state.activeQuestion!.timer.deadlineAt = state.lastSavedAt - 1;
    const h = harness(state);
    success(h.system({ type: 'room.restored' }));
    expect(h.state.activeQuestion!.timer).toMatchObject({ status: 'paused', remainingMs: 0 });
  });

  it('archives one all-over attempt, clears bids and suggestions, and never offers a second rebid', () => {
    const h = harness(createAllOverFixture());
    success(h.host({ type: 'bids.reveal' }));
    success(h.host({ type: 'rebid.start' }));
    const active = h.state.activeQuestion!;
    expect(active).toMatchObject({ stage: 'bidding', attempt: 2, currentAttempt: { lockedBids: {}, suggestions: {}, allOver: false } });
    expect(active.earlierAttempts).toHaveLength(1);
    success(h.player('player-1', { type: 'bid.submit', value: { kind: 'price', amountCents: 2000 } }));
    success(h.host({ type: 'bidding.close' }));
    expect(h.host({ type: 'rebid.start' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    revealAndScore(h);
    expect(h.state.history[0]!.attempts).toHaveLength(2);
    expect(h.state.history[0]!.results.every(result => result.points === 0)).toBe(true);
    expect(h.state.scoreLedger.every(event => event.source.kind === 'question' && event.source.attempt === 2)).toBe(true);
  });
});

describe('scoring, invalidation and finals', () => {
  it('reveals every item and then the total before committing one score set', () => {
    const scoring = referenceScoring();
    const scoreClosest = vi.spyOn(scoring, 'scoreClosest');
    const h = harness(createCartRevealFixture(), createEngine({ scoring }), false);
    expect(h.host({ type: 'results.show' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    success(h.host({ type: 'price.revealNext' }));
    expect(h.state.activeQuestion!.revealProgress).toEqual({ revealedItemCount: 2, totalRevealed: false });
    success(h.host({ type: 'price.revealNext' }));
    const revision = h.state.scoreRevision;
    const cmd = { type: 'results.show', commandId: 'score-cart' } as const;
    success(h.host(cmd));
    expect(h.state.scoreRevision).toBe(revision + 1);
    expect(scoreClosest).toHaveBeenCalledOnce();
    expect(success(h.host(cmd)).changed).toBe(false);
    expect(h.host({ type: 'results.show' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    expect(scoreClosest).toHaveBeenCalledOnce();
    expect(h.state.history.at(-1)!.leaderboardAfter).toEqual(scoring.rankLeaderboard({ teams: Object.values(h.state.teams).map(team => ({ teamId: team.id, totalPoints: team.totalPoints })), tiebreakResults: [] }));
  });

  it.each(['preview', 'presenting', 'bidding', 'closed', 'bids_revealed', 'price_reveal', 'results', 'leaderboard'] as const)('invalidates at %s, voids prior awards, and puts a backup at the next cursor slot', stage => {
    const h = harness(createLobbyFixture());
    success(h.host({ type: 'game.start' })); success(h.host({ type: 'round.begin' }));
    if (stage !== 'preview') success(h.host({ type: 'question.present' }));
    if (!['preview', 'presenting'].includes(stage)) success(h.host({ type: 'bidding.open' }));
    if (!['preview', 'presenting', 'bidding'].includes(stage)) success(h.host({ type: 'bidding.close' }));
    if (['bids_revealed', 'price_reveal', 'results', 'leaderboard'].includes(stage)) success(h.host({ type: 'bids.reveal' }));
    if (['price_reveal', 'results', 'leaderboard'].includes(stage)) success(h.host({ type: 'price.reveal' }));
    if (['results', 'leaderboard'].includes(stage)) success(h.host({ type: 'results.show' }));
    if (stage === 'leaderboard') success(h.host({ type: 'leaderboard.show' }));
    const questionId = h.state.activeQuestion!.questionId;
    const revision = h.state.scoreRevision;
    const backup = h.state.lineup.backups.find(question => question.type === 'single')!;
    success(h.host({ type: 'question.invalidate', replaceWithBackup: true }));
    expect(h.state.scoreRevision).toBe(revision + 1);
    expect(h.state.activeQuestion).toBeNull();
    expect(h.state.history.find(history => history.questionId === questionId)).toMatchObject({ invalidated: true });
    expect(h.state.scoreLedger.every(event => event.void)).toBe(true);
    success(h.host({ type: 'game.next' }));
    expect(h.state.activeQuestion!.questionId).toBe(backup.id);
    expect(h.state.cursor).toEqual({ roundIndex: 0, questionIndex: 0 });
  });

  it('shortens rounds when no backup exists or none is requested; reset restores a valid full lobby', () => {
    const h = harness(createResultsFixture());
    success(h.host({ type: 'question.invalidate', replaceWithBackup: false }));
    expect(h.state.lineup.rounds[0].questions).toHaveLength(4);
    success(h.host({ type: 'game.next' }));
    expect(h.state.activeQuestion!.questionId).toBe('test-question-single-2');
    success(h.host({ type: 'question.invalidate', replaceWithBackup: true }));
    success(h.host({ type: 'game.next' }));
    success(h.host({ type: 'question.invalidate', replaceWithBackup: true }));
    expect(h.state.lineup.rounds[0].questions).toHaveLength(3);
    success(h.host({ type: 'game.reset', keepRoster: true }));
    expect(h.state.history).toEqual([]);
    expect(h.state.lineup.rounds[0].questions).toHaveLength(5);
    expect(Object.keys(h.state.players)).toHaveLength(22);
    expect(Object.values(h.state.teams).every(team => team.totalPoints === 0)).toBe(true);
    success(h.host({ type: 'game.reset', keepRoster: false }));
    expect(h.state.players).toEqual({}); expect(h.state.teams).toEqual({});
  });

  it('rejects ineligible tiebreak bids and records ordering without points or score revision', () => {
    const h = harness(createTiebreakFixture());
    expect(h.player('player-1', { type: 'bid.submit', value: { kind: 'price', amountCents: 1 } })).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } });
    expect(h.player('player-2', { type: 'suggestion.set', value: { kind: 'price', amountCents: 1 } })).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } });
    const revision = h.state.scoreRevision;
    const count = h.state.scoreLedger.length;
    revealAndScore(h);
    expect(h.state.scoreRevision).toBe(revision); expect(h.state.scoreLedger).toHaveLength(count);
    expect(h.state.tiebreakResults[0]!.entries).toEqual([{ teamId: 'team-3', rank: 1, differenceCents: 100 }, { teamId: 'team-4', rank: 2, differenceCents: null }]);
    success(h.host({ type: 'score.adjust', teamId: 'team-3', deltaPoints: 1, reason: 'Correction' }));
    expect(h.state.tiebreakResults).toEqual([]);
    expect(h.state.activeQuestion).toBeNull();
    expect(h.state.scoreRevision).toBe(revision + 1);
  });

  it('supports same-millisecond adjustments, invalidates tiebreak results, and clears final progress on reset', () => {
    const h = harness(createFinishedFixture());
    const initialRevision = h.state.scoreRevision;
    const first = { type: 'score.adjust', teamId: 'team-1', deltaPoints: 1, reason: 'Correction', commandId: 'manual-one' } as const;
    const result = success(checked(h.state, () => h.engine.applyHostCommand(h.state, first, { sessionId: 'fixed-host' }, h.clock.context())));
    const final = success(checked(result.state, () => h.engine.applyHostCommand(result.state, { ...first, deltaPoints: -1, commandId: 'manual-two' }, { sessionId: 'fixed-host' }, h.clock.context())));
    expect(final.state.scoreRevision).toBe(initialRevision + 2); expect(final.state.tiebreakResults).toEqual([]);
    expect(final.state.teams['team-1']!.totalPoints).toBe(h.state.teams['team-1']!.totalPoints);
    success(h.host({ type: 'game.reset', keepRoster: true }));
    expect(h.state.finalStep).toBeNull(); expect(h.state.scoreRevision).toBe(0);
    advanceToBidding(h);
    success(h.host({ type: 'game.end' }));
    expect(h.state.phase).toBe('ended'); expect(h.state.activeQuestion!.timer.status).toBe('expired');
  });
});
