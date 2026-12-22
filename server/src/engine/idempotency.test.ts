import { describe, expect, it } from 'vitest';
import { createBiddingFixture, createLobbyFixture } from '../testing/fixtures';
import { MAX_COMMAND_RECEIPTS } from './index';
import { checked, checkLegality, harness, success } from './test-support';

describe('pure transitions and replay receipts', () => {
  it('keeps ids scoped to actors, fingerprints independent of key order, and retries inert after later state changes', () => {
    const h = harness(createLobbyFixture());
    const command = { type: 'player.rename', playerId: 'player-1', name: 'Santa', commandId: 'same-id' } as const;
    const accepted = success(h.host(command));
    expect(accepted.state.commandReceipts).toHaveLength(1);
    success(h.host({ type: 'player.rename', playerId: 'player-1', name: 'Claus' }));
    const before = h.state;
    expect(success(h.host({ name: 'Santa', commandId: 'same-id', playerId: 'player-1', type: 'player.rename' })).state).toBe(before);
    expect(h.host({ ...command, name: 'Different' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const anotherActor = success(checked(h.state, () => h.engine.applyHostCommand(h.state, command, { sessionId: 'other-host' }, h.clock.context())));
    expect(anotherActor.state.players['player-1']!.name).toBe('Santa');
    expect(anotherActor.changed).toBe(true);
    success(h.host({ type: 'game.reset', keepRoster: false }));
    expect(success(h.host(command)).changed).toBe(false);
    expect(h.state.players).toEqual({});
  });

  it('never creates a second team, relocks after unlock, or emits duplicate effects on command replay', () => {
    const h = harness();
    const player = success(h.register(1)).data!.playerId;
    const create = { type: 'team.create', name: 'The Sleighers', commandId: 'create-once' } as const;
    success(h.player(player, create));
    expect(success(h.player(player, create)).changed).toBe(false);
    expect(Object.keys(h.state.teams)).toHaveLength(1);
    const b = harness(createBiddingFixture());
    const bid = { type: 'bid.submit', value: { kind: 'price', amountCents: 999 }, commandId: 'lock-once' } as const;
    success(b.player('player-9', bid));
    success(b.host({ type: 'bid.unlock', teamId: 'team-3' }));
    expect(success(b.player('player-9', bid)).changed).toBe(false);
    expect(b.state.activeQuestion!.currentAttempt.lockedBids['team-3']).toBeUndefined();
    expect(b.player('player-9', { ...bid, value: { kind: 'price', amountCents: 998 } })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const reload = { type: 'display.reload', commandId: 'reload-once' } as const;
    expect(success(b.host(reload)).notices[0]).toMatchObject({ audience: { kind: 'display' }, event: { type: 'display.reload' } });
    expect(success(b.host(reload)).notices).toEqual([]);
  });

  it('retains all receipts at the bound and refuses fresh ids while continuing to acknowledge old ones', () => {
    const h = harness(createLobbyFixture(), undefined, false);
    const command = { type: 'display.reload', commandId: 'retained-first' } as const;
    success(h.host(command));
    const bounded = structuredClone(h.state);
    while (bounded.commandReceipts.length < MAX_COMMAND_RECEIPTS) {
      const n = bounded.commandReceipts.length;
      bounded.commandReceipts.push({ actorKey: 'host:older-session', commandId: `older-${n}`, at: bounded.updatedAt, fingerprint: '{}', data: null });
    }
    expect(success(checked(bounded, () => h.engine.applyHostCommand(bounded, command, { sessionId: 'test-host' }, h.clock.context()))).changed).toBe(false);
    expect(checked(bounded, () => h.engine.applyHostCommand(bounded, { ...command, commandId: 'fresh' }, { sessionId: 'test-host' }, h.clock.context()))).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
    expect(bounded.commandReceipts).toHaveLength(MAX_COMMAND_RECEIPTS);
    checkLegality(h.engine, bounded);
  }, 20000);

  it('returns identical transitions when supplied the same state, time, ids and presence', () => {
    const h = harness(createBiddingFixture());
    const command = { type: 'bidding.close', commandId: 'deterministic' } as const;
    const context = { now: h.state.updatedAt + 1, nextId: () => 'deterministic-notice', presence: { isPlayerConnected: () => false } };
    const first = checked(h.state, () => h.engine.applyHostCommand(h.state, command, { sessionId: 'host' }, context));
    const second = checked(h.state, () => h.engine.applyHostCommand(h.state, command, { sessionId: 'host' }, context));
    expect(first).toEqual(second);
  });
});
