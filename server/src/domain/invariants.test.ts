import { describe, expect, it } from 'vitest';
import { assertRoomStateInvariants } from './invariants';
import { createBiddingFixture, createCartRevealFixture, createFinishedFixture, createLobbyFixture, createResultsFixture, ROOM_FIXTURE_FACTORIES } from '../testing/fixtures';
import { createTestContext, FIXTURE_NOW } from '../testing/context';

describe('shared RoomState fixtures', () => {
  it.each(Object.entries(ROOM_FIXTURE_FACTORIES))('%s is internally consistent and round-trips JSON', (_name, create) => {
    const state = create();
    expect(() => assertRoomStateInvariants(state)).not.toThrow();
    expect(() => assertRoomStateInvariants(JSON.parse(JSON.stringify(state)))).not.toThrow();
  });
  it('has the 22-person, six-team party roster', () => {
    const state = createLobbyFixture();
    expect(Object.keys(state.players)).toHaveLength(22);
    expect(Object.values(state.teams).map(team => team.memberIds.length)).toEqual([4, 4, 4, 4, 3, 3]);
  });
  it('requires the saved timestamp to match the engine update timestamp', () => {
    const state = createBiddingFixture();
    expect(state.lastSavedAt).toBe(state.updatedAt);
    expect(() => assertRoomStateInvariants(state)).not.toThrow();
    state.lastSavedAt--;
    expect(() => assertRoomStateInvariants(state)).toThrow(/lastSavedAt === updatedAt/);
    state.lastSavedAt = state.updatedAt + 1;
    expect(() => assertRoomStateInvariants(state)).toThrow(/lastSavedAt === updatedAt/);
    state.lastSavedAt = state.updatedAt;
    state.createdAt = state.updatedAt + 1;
    expect(() => assertRoomStateInvariants(state)).toThrow(/createdAt <= lastSavedAt/);
  });
  it('includes full history, all rounds, a rebid and a resolved third-place tiebreak', () => {
    const state = createFinishedFixture();
    expect(state.history).toHaveLength(18);
    expect(state.scoreLedger).toHaveLength(17 * 6);
    expect(state.history.some(history => history.attempts.length === 2)).toBe(true);
    expect(state.tiebreakResults[0]?.place).toBe(3);
  });
  it('rejects broken captain, capacity, ledger, bid, reveal and JSON invariants descriptively', () => {
    const captain = createLobbyFixture(); captain.teams['team-1']!.captainId = 'player-5';
    expect(() => assertRoomStateInvariants(captain)).toThrow(/captain/);
    const capacity = createLobbyFixture(); capacity.settings.teamCapacity = 3;
    expect(() => assertRoomStateInvariants(capacity)).toThrow(/capacity/);
    const ledger = createResultsFixture(); ledger.teams['team-1']!.totalPoints++;
    expect(() => assertRoomStateInvariants(ledger)).toThrow(/ledger total/);
    const bid = createBiddingFixture(); bid.activeQuestion!.currentAttempt.lockedBids['unknown'] = { teamId: 'unknown', playerId: 'player-1', value: { kind: 'price', amountCents: 100 }, lockedAt: FIXTURE_NOW };
    expect(() => assertRoomStateInvariants(bid)).toThrow(/missing team/);
    const reveal = createCartRevealFixture(); reveal.activeQuestion!.revealProgress.revealedItemCount = 99;
    expect(() => assertRoomStateInvariants(reveal)).toThrow(/reveal progress/);
    const early = createBiddingFixture(); early.activeQuestion!.revealProgress = { revealedItemCount: 1, totalRevealed: true };
    expect(() => assertRoomStateInvariants(early)).toThrow(/before price_reveal/);
    const invalidJson = { ...createLobbyFixture(), connection: new Map() };
    expect(() => assertRoomStateInvariants(invalidJson)).toThrow(/plain data/);
  });
  it('rejects duplicate non-void scoring even if totals are updated to conceal it', () => {
    const state = createResultsFixture();
    const duplicate = structuredClone(state.scoreLedger[0]!); duplicate.id = 'duplicate-score';
    state.scoreLedger.push(duplicate); state.teams[duplicate.teamId]!.totalPoints += duplicate.points;
    expect(() => assertRoomStateInvariants(state)).toThrow(/duplicate team awards/);
  });
  it('creates fresh fixtures without shared mutable data', () => {
    const first = createLobbyFixture(); first.settings.audio.muted = true;
    expect(createLobbyFixture().settings.audio.muted).toBe(false);
  });
  it('injects a fixed clock, sequential ids and runtime-only presence', () => {
    const clock = createTestContext(); const initial = clock.context();
    expect(initial.now).toBe(FIXTURE_NOW); expect(initial.nextId('team')).toBe('team-1');
    expect(clock.advance(100).nextId('player')).toBe('player-2'); expect(clock.context().now).toBe(FIXTURE_NOW + 100);
    expect(initial.now).toBe(FIXTURE_NOW);
    clock.setConnected('player-1', true); expect(initial.presence.isPlayerConnected('player-1')).toBe(true);
  });
});

it('clears tiebreaks after same-millisecond adjustments even when totals return to their old values', () => {
  const state = createFinishedFixture();
  for (const [index, delta] of [1, -1].entries()) {
    const commandId = `adjust-${index}`;
    state.scoreLedger.push({ id: `manual-${index}`, teamId: 'team-1', points: delta, createdAt: FIXTURE_NOW, void: false, voidReason: null, source: { kind: 'adjustment', reason: 'Fixture correction', commandId } });
    state.auditLog.push({ id: `audit-${index}`, at: FIXTURE_NOW, actor: { role: 'host', sessionId: 'fixture-host' }, action: 'score.adjust', detail: 'Fixture correction', commandId, target: { kind: 'team', teamId: 'team-1' } });
    state.scoreRevision++;
  }
  expect(() => assertRoomStateInvariants(state)).toThrow(/stale tiebreak/);
});
