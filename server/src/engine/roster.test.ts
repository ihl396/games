import { describe, expect, it } from 'vitest';
import { TEAM_COLOUR_KEYS, TEAM_ICON_KEYS } from '../../../shared/src/index';
import { createBiddingFixture, createLobbyFixture } from '../testing/fixtures';
import { advanceToBidding, harness, hash, revealAndScore, success } from './test-support';

describe('roster and credentials', () => {
  it('sanitises unique names, rotates an existing device credential, and never registers twice', () => {
    const h = harness();
    const joined = success(h.register(1, ' <Santa>\n  Claus\u0000 '));
    const playerId = joined.data!.playerId;
    expect(h.state.players[playerId]!.name).toBe('Santa Claus');
    expect(joined.notices.map(notice => notice.event.type)).toEqual(['player.joined']);
    expect(h.register(2, 'santa CLAUS')).toMatchObject({ ok: false, error: { code: 'NAME_TAKEN' } });
    expect(h.register(2, '<>\u0000')).toMatchObject({ ok: false, error: { code: 'NAME_INVALID' } });
    expect(success(h.register(1, 'Santa Claus')).changed).toBe(false);
    success(h.host({ type: 'registration.set', open: false }));
    const rotated = success(h.register(1, 'Name ignored on recovery', { tokenHash: hash(99) }));
    expect(rotated.data).toEqual({ playerId, existing: true });
    expect(rotated.notices).toEqual([]);
    expect(Object.keys(h.state.players)).toHaveLength(1);
    expect(h.state.players[playerId]!.tokenHash).toBe(hash(99));
    expect(h.register(2)).toMatchObject({ ok: false, error: { code: 'REGISTRATION_CLOSED' } });
    success(h.host({ type: 'player.rename', playerId, name: ' 🎅 '.repeat(30) }));
    expect(Array.from(h.state.players[playerId]!.name).length).toBeLessThanOrEqual(20);
    success(h.host({ type: 'player.remove', playerId }));
    expect(h.register(1, 'Again', { tokenHash: hash(100) })).toMatchObject({ ok: false, error: { code: 'REGISTRATION_CLOSED' } });
    expect(h.state.players[playerId]!.removedAt).not.toBeNull();
    expect(h.state.players[playerId]!.tokenHash).toBe(hash(99));
    expect(h.player(playerId, { type: 'captain.claim' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it.each([false, true])('registers a fresh player after removal and keeps retries idempotent (isBot=%s)', isBot => {
    const h = harness();
    const deviceId = isBot ? 'bot:phone' : 'phone';
    const originalId = success(h.register(1, 'Original', { deviceId, isBot })).data!.playerId;
    const createTeam = { type: 'team.create', name: 'Original team', commandId: 'create-team' } as const;
    success(h.player(originalId, createTeam));
    const teamId = h.state.players[originalId]!.teamId!;
    success(h.host({ type: 'player.issueRejoin', playerId: originalId }, {
      rejoinCredential: { tokenHash: hash(50), expiresAt: h.clock.context().now + 1000 },
    }));
    const remove = { type: 'player.remove', playerId: originalId, commandId: 'remove-original' } as const;
    success(h.host(remove));
    const tombstone = h.state.players[originalId]!;
    const receipts = h.state.commandReceipts;

    const joined = success(h.register(2, ' <Returning>  Guest ', { deviceId, isBot }));
    const playerId = joined.data!.playerId;
    expect(joined.data).toEqual({ playerId, existing: false });
    expect(playerId).not.toBe(originalId);
    expect(joined.notices.map(notice => notice.event)).toEqual([{ type: 'player.joined', playerId }]);
    expect(h.state.players[playerId]).toEqual({
      id: playerId, name: 'Returning Guest', deviceId, isBot, tokenHash: hash(2),
      joinedAt: h.clock.context().now, removedAt: null, teamId: null, teamJoinedAt: null, rejoin: null,
    });
    expect(h.state.players[originalId]).toEqual({ ...tombstone, deviceId: expect.any(String) });
    expect(h.state.players[originalId]!.deviceId).not.toBe(deviceId);
    expect(h.state.teams[teamId]!.memberIds).toEqual([]);
    expect(h.state.commandReceipts).toEqual(receipts);
    expect(h.player(originalId, { type: 'team.join', teamId })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(h.system({ type: 'player.rejoined', playerId: originalId, rejoinTokenHash: hash(50), newTokenHash: hash(51) })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(h.register(1, 'Old token', { deviceId, isBot })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    const beforeRetries = h.state;
    expect(success(h.host(remove)).changed).toBe(false);
    expect(success(h.player(originalId, createTeam)).changed).toBe(false);
    const retry = success(h.register(2, 'Ignored', { deviceId, isBot }));
    expect(retry).toMatchObject({ changed: false, data: { playerId, existing: true }, notices: [] });
    expect(h.state).toBe(beforeRetries);
    success(h.host({ type: 'registration.set', open: false }));
    expect(success(h.register(3, '', { deviceId, isBot })).data).toEqual({ playerId, existing: true });
    expect(h.state.players[playerId]!.name).toBe('Returning Guest');
    expect(h.state.players[playerId]!.tokenHash).toBe(hash(3));
    expect(Object.keys(h.state.players)).toHaveLength(2);

    success(h.host({ type: 'player.remove', playerId }));
    success(h.host({ type: 'registration.set', open: true }));
    const third = success(h.register(4, 'Returning Guest', { deviceId, isBot }));
    expect(third.data!.existing).toBe(false);
    expect([originalId, playerId]).not.toContain(third.data!.playerId);
    expect(Object.keys(h.state.players)).toHaveLength(3);
    expect(Object.values(h.state.players).filter(player => player.removedAt === null)).toHaveLength(1);
  });

  it('applies new-guest validation after removal without changing the tombstone on refusal', () => {
    const h = harness();
    const playerId = success(h.register(1, 'Original')).data!.playerId;
    success(h.register(2, 'Taken'));
    success(h.host({ type: 'player.remove', playerId }));
    const before = h.state;
    expect(h.register(1, '<>\u0000', { tokenHash: hash(3) })).toMatchObject({ ok: false, error: { code: 'NAME_INVALID' } });
    expect(h.register(1, ' <tAkEn> ', { tokenHash: hash(3) })).toMatchObject({ ok: false, error: { code: 'NAME_TAKEN' } });
    expect(h.register(1, 'Original', { tokenHash: 'invalid' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(h.register(1, 'Original')).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(h.state).toBe(before);
    success(h.host({ type: 'registration.set', open: false }));
    const closed = h.state;
    expect(h.register(1, 'Original', { tokenHash: hash(3) })).toMatchObject({ ok: false, error: { code: 'REGISTRATION_CLOSED' } });
    expect(h.state).toBe(closed);
    success(h.host({ type: 'registration.set', open: true }));
    expect(success(h.register(1, 'Original', { tokenHash: hash(3) })).data!.existing).toBe(false);
  });

  it.each([1, 2])('makes a removed name available to device %s', device => {
    const h = harness();
    const playerId = success(h.register(1, 'Santa Claus')).data!.playerId;
    success(h.host({ type: 'player.remove', playerId }));
    const joined = success(h.register(device, ' <santa>  CLAUS ', { tokenHash: hash(3) }));
    expect(joined.data).toEqual({ playerId: expect.any(String), existing: false });
    expect(joined.data!.playerId).not.toBe(playerId);
    expect(h.state.players[joined.data!.playerId]!.name).toBe('santa CLAUS');
    expect(h.state.players[playerId]!.name).toBe('Santa Claus');
  });

  it('refuses removed-device registration after the game ends', () => {
    const h = harness();
    const playerId = success(h.register(1)).data!.playerId;
    success(h.host({ type: 'player.remove', playerId }));
    success(h.host({ type: 'game.end' }));
    success(h.host({ type: 'registration.set', open: true }));
    const before = h.state;
    expect(h.register(1, 'Returning', { tokenHash: hash(2) })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    expect(h.state).toBe(before);
  });

  it('keeps retired device bindings unique when their names collide with real devices', () => {
    const h = harness();
    const originalId = success(h.register(1)).data!.playerId;
    const reserved = `removed:${originalId}`;
    const otherId = success(h.register(2, 'Other', { deviceId: reserved })).data!.playerId;
    success(h.host({ type: 'player.remove', playerId: originalId }));
    const returningId = success(h.register(1, 'Returning', { tokenHash: hash(3) })).data!.playerId;
    expect(h.state.players[originalId]!.deviceId).not.toBe(reserved);
    expect(success(h.register(2, 'Ignored', { deviceId: reserved })).data).toEqual({ playerId: otherId, existing: true });
    expect(success(h.register(1, 'Ignored', { tokenHash: hash(3) })).data).toEqual({ playerId: returningId, existing: true });
    const retiredId = h.state.players[originalId]!.deviceId;
    const newcomer = success(h.register(4, 'New phone', { deviceId: retiredId }));
    expect(newcomer.data!.existing).toBe(false);
    expect(h.state.players[originalId]!.deviceId).not.toBe(retiredId);
    expect(h.state.players[originalId]!.removedAt).not.toBeNull();
  });

  it('assigns distinct colours/icons in creation order, enforces limits, and preserves tombstones', () => {
    const h = harness();
    for (let i = 0; i < 6; i++) success(h.host({ type: 'team.create', name: `Team ${i}` }));
    expect(Object.values(h.state.teams).map(team => team.colour)).toEqual(TEAM_COLOUR_KEYS.slice(0, 6));
    expect(Object.values(h.state.teams).map(team => team.icon)).toEqual(TEAM_ICON_KEYS.slice(0, 6));
    expect(h.host({ type: 'team.create', name: 'Seventh' })).toMatchObject({ ok: false, error: { code: 'TEAM_LIMIT_REACHED' } });
    const first = Object.keys(h.state.teams)[0]!;
    success(h.host({ type: 'team.delete', teamId: first }));
    success(h.host({ type: 'team.create', name: '<Team> 0' }));
    expect(h.state.teams[first]!.deletedAt).not.toBeNull();
    expect(Object.values(h.state.teams).at(-1)!.icon).toBe('star');
    const last = Object.values(h.state.teams).at(-1)!;
    expect(h.host({ type: 'team.rename', teamId: last.id, name: 'TEAM 1' })).toMatchObject({ ok: false, error: { code: 'TEAM_NAME_TAKEN' } });
    success(h.host({ type: 'team.rename', teamId: last.id, name: ' New  Name <> ' }));
    expect(h.state.teams[last.id]!.name).toBe('New Name');
    for (let i = 0; i < 15; i++) {
      const team = Object.values(h.state.teams).find(team => team.deletedAt === null)!;
      success(h.host({ type: 'team.delete', teamId: team.id }));
      success(h.host({ type: 'team.create', name: `Recycled ${i}` }));
    }
  });

  it('enforces capacity for host moves and self joins, promoting longest-standing members', () => {
    const h = harness(createLobbyFixture());
    expect(h.host({ type: 'player.move', playerId: 'player-22', teamId: 'team-1' })).toMatchObject({ ok: false, error: { code: 'TEAM_FULL' } });
    expect(h.player('player-22', { type: 'team.join', teamId: 'team-1' })).toMatchObject({ ok: false, error: { code: 'TEAM_FULL' } });
    expect(h.host({ type: 'team.delete', teamId: 'team-1' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    success(h.player('player-1', { type: 'team.leave' }));
    expect(h.state.teams['team-1']!.captainId).toBe('player-2');
    success(h.player('player-22', { type: 'team.join', teamId: 'team-1' }));
    expect(h.state.teams['team-1']!.memberIds).toEqual(['player-2', 'player-3', 'player-4', 'player-22']);
    success(h.host({ type: 'player.remove', playerId: 'player-2' }));
    expect(h.state.teams['team-1']!.captainId).toBe('player-3');
    success(h.host({ type: 'captain.set', teamId: 'team-1', playerId: 'player-22' }));
    expect(h.host({ type: 'captain.set', teamId: 'team-1', playerId: 'player-5' })).toMatchObject({ ok: false, error: { code: 'NOT_ON_TEAM' } });
    success(h.host({ type: 'registration.set', open: false }));
    expect(h.player('player-1', { type: 'team.join', teamId: 'team-1' })).toMatchObject({ ok: false, error: { code: 'REGISTRATION_CLOSED' } });
  });

  it('allows new players to join mid-game, freezes eligibility, and removes private suggestions with membership', () => {
    const h = harness(createBiddingFixture());
    success(h.host({ type: 'registration.set', open: true }));
    expect(h.player('player-2', { type: 'team.leave' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
    const newcomer = success(h.register(30)).data!.playerId;
    success(h.player(newcomer, { type: 'team.join', teamId: 'team-6' }));
    expect(h.state.teams['team-6']!.memberIds).toContain(newcomer);
    const suggestion = success(h.player(newcomer, { type: 'suggestion.set', value: { kind: 'price', amountCents: 1000 } }));
    expect(suggestion.notices).toHaveLength(1);
    expect(suggestion.notices[0]).toMatchObject({ audience: { kind: 'team', teamId: 'team-6' }, event: { type: 'suggestion.received', playerId: newcomer } });
    success(h.host({ type: 'player.remove', playerId: newcomer }));
    expect(h.state.activeQuestion!.currentAttempt.suggestions['team-6']?.[newcomer]).toBeUndefined();
    success(h.host({ type: 'player.remove', playerId: 'player-1' }));
    expect(h.state.teams['team-1']!.captainId).toBe('player-2');
    const returning = success(h.register(31, 'Returning captain', { deviceId: 'fixture-device-1' }));
    expect(returning.data!.existing).toBe(false);
    expect(returning.data!.playerId).not.toBe('player-1');
    expect(h.state.players[returning.data!.playerId]!.teamId).toBeNull();
    expect(h.state.activeQuestion!.currentAttempt.lockedBids['team-1']!.playerId).toBe('player-1');
    success(h.host({ type: 'player.move', playerId: 'player-2', teamId: 'team-6' }));
    expect(h.state.activeQuestion!.currentAttempt.suggestions['team-1']?.['player-2']).toBeUndefined();
  });

  it('allows a captain claim only on disconnection', () => {
    const h = harness(createBiddingFixture());
    h.clock.setConnected('player-1', true);
    expect(h.player('player-2', { type: 'captain.claim' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    h.clock.setConnected('player-1', false);
    success(h.player('player-2', { type: 'captain.claim' }));
    expect(h.state.teams['team-1']!.captainId).toBe('player-2');
    expect(success(h.player('player-2', { type: 'captain.claim' })).changed).toBe(false);
    h.clock.setConnected('player-2', true);
    expect(h.player('player-2', { type: 'captain.claim' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    success(h.host({ type: 'bid.unlock', teamId: 'team-1' }));
    success(h.player('player-2', { type: 'bid.submit', value: { kind: 'price', amountCents: 999 } }));
  });

  it('lets a newly registered player create a mid-game team eligible from the next question', () => {
    const h = harness(createLobbyFixture());
    success(h.host({ type: 'settings.update', patch: { maxTeams: 7 } }));
    advanceToBidding(h);
    success(h.host({ type: 'registration.set', open: true }));
    const player = success(h.register(30)).data!.playerId;
    success(h.player(player, { type: 'team.create', name: 'Late arrivals' }));
    const teamId = h.state.players[player]!.teamId!;
    expect(h.state.activeQuestion!.eligibleTeamIds).not.toContain(teamId);
    expect(h.player(player, { type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } })).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } });
    revealAndScore(h);
    success(h.host({ type: 'game.next' }));
    advanceToBidding(h);
    expect(h.state.activeQuestion!.eligibleTeamIds).toContain(teamId);
    success(h.player(player, { type: 'bid.submit', value: { kind: 'price', amountCents: 1100 } }));
  });

  it('issues, retries, rotates, consumes once and expires rejoin credentials', () => {
    const h = harness(createLobbyFixture());
    expect(h.host({ type: 'player.issueRejoin', playerId: 'player-1' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const expiresAt = h.clock.context().now + 1000;
    const command = { type: 'player.issueRejoin', playerId: 'player-1', commandId: 'rejoin-link' } as const;
    success(h.host(command, { rejoinCredential: { tokenHash: hash(400), expiresAt } }));
    expect(success(h.host(command)).changed).toBe(false);
    expect(h.system({ type: 'player.rejoined', playerId: 'player-1', rejoinTokenHash: hash(401), newTokenHash: hash(500) })).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } });
    success(h.system({ type: 'player.rejoined', playerId: 'player-1', rejoinTokenHash: hash(400), newTokenHash: hash(500) }));
    expect(h.state.players['player-1']!.rejoin).toBeNull();
    expect(h.state.players['player-1']!.tokenHash).toBe(hash(500));
    expect(h.system({ type: 'player.rejoined', playerId: 'player-1', rejoinTokenHash: hash(400), newTokenHash: hash(501) })).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } });
    success(h.host({ type: 'player.issueRejoin', playerId: 'player-1' }, { rejoinCredential: { tokenHash: hash(402), expiresAt } }));
    h.clock.advance(expiresAt - h.clock.context().now);
    expect(h.system({ type: 'player.rejoined', playerId: 'player-1', rejoinTokenHash: hash(402), newTokenHash: hash(502) })).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } });
  });

  it('requires two non-empty teams and drops empty teams at start', () => {
    const h = harness();
    expect(h.host({ type: 'game.start' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    const first = success(h.register(1)).data!.playerId;
    const second = success(h.register(2)).data!.playerId;
    success(h.player(first, { type: 'team.create', name: 'First' }));
    expect(h.host({ type: 'game.start' })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    success(h.player(second, { type: 'team.create', name: 'Second' }));
    success(h.host({ type: 'team.create', name: 'Empty' }));
    const empty = Object.values(h.state.teams).find(team => team.name === 'Empty')!;
    advanceToBidding(h);
    expect(h.state.teams[empty.id]!.deletedAt).not.toBeNull();
    expect(h.state.activeQuestion!.eligibleTeamIds).not.toContain(empty.id);
    expect(h.state.registrationOpen).toBe(false);
  });
});
