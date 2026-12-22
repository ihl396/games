import { randomInt } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_DEVICE_ID_PREFIX, parseRejoinToken, ROOM_CODE_ALPHABET } from '../../../shared/src/index';
import type { HostCommand, HostView, TimerState } from '../../../shared/src/index';
import type { Runtime } from '../contracts/runtime';
import { createBiddingFixture, createFinishedFixture, createLobbyFixture, createResultsFixture } from '../testing/fixtures';
import { FIXTURE_NOW } from '../testing/context';
import { createRuntime } from './index';
import { hashToken, REJOIN_LIFETIME_MS } from './credentials';
import { changed, dataOf, doubles, playerToken, unchanged, withTokens } from './testing';

vi.mock('node:crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomInt: vi.fn(actual.randomInt) };
});

const runtimes: Runtime[] = [];
function setup(initial = [withTokens()]) {
  const d = doubles(initial);
  const runtime = createRuntime(d.dependencies);
  runtimes.push(runtime);
  return { ...d, runtime, rooms: runtime.rooms };
}
const host = (rooms: Runtime['rooms'], command: HostCommand) => rooms.applyHostCommand('abc234', 'host-session', command);
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(FIXTURE_NOW); });
afterEach(() => { for (const runtime of runtimes.splice(0)) runtime.close(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('durable room orchestration', () => {
  it('executes ordered transitions, saves before publishing, preserves engine timestamps, and detaches snapshots', () => {
    const { rooms, engine, store, saved } = setup();
    const order: string[] = [];
    engine.applyHostCommand.mockImplementation((state, command, _actor, ctx) => {
      order.push(`engine:${state.version}:${command.commandId}`);
      expect(ctx.now).toBe(FIXTURE_NOW);
      expect(ctx.nextId('room')).toMatch(/^room-[a-f\d-]{36}$/);
      expect(ctx.nextId('player')).not.toBe(ctx.nextId('player'));
      expect(ctx.presence.isPlayerConnected('player-1')).toBe(false);
      return changed(state, ctx);
    });
    store.saveRoom.mockImplementation(state => {
      order.push(`save:${state.version}`);
      expect(rooms.getRoom('ABC234')!.version).toBe(state.version - 1);
      saved.set(state.roomCode, structuredClone(state));
    });
    rooms.subscribe(code => {
      const state = rooms.getRoom(code)!;
      expect(state).toEqual(saved.get(code));
      order.push(`publish:${state.version}`);
    });
    expect(host(rooms, { type: 'game.start', commandId: 'first' })).toEqual({ ok: true });
    expect(host(rooms, { type: 'round.begin', commandId: 'second' })).toEqual({ ok: true });
    expect(order).toEqual(['engine:28:first', 'save:29', 'publish:29', 'engine:29:second', 'save:30', 'publish:30']);
    const snapshot = rooms.getRoom(' abc234 ')!;
    expect(snapshot.lastSavedAt).toBe(FIXTURE_NOW);
    snapshot.settings.audio.volume = 0;
    expect(rooms.getRoom('ABC234')!.settings.audio.volume).toBe(0.8);
  });

  it('rolls back failed persistence, publishes nothing, and allows a successful retry', () => {
    const { rooms, store, saved } = setup();
    const listener = vi.fn(); rooms.subscribe(listener);
    const before = rooms.getRoom('ABC234');
    store.saveRoom.mockImplementationOnce(() => { throw new Error('Disk unavailable: private path'); });
    const command = { type: 'registration.set', commandId: 'retry', open: false } as const;
    expect(host(rooms, command)).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'The server could not complete the operation.' } });
    expect(rooms.getRoom('ABC234')).toEqual(before);
    expect(saved.get('ABC234')).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
    expect(host(rooms, command)).toEqual({ ok: true });
    expect(listener).toHaveBeenCalledOnce();
    expect(rooms.getRoom('ABC234')!.registrationOpen).toBe(false);
  });

  it('does not save/publish rejected or unchanged transitions and isolates failing subscribers', () => {
    const { rooms, engine, store } = setup();
    const listener = vi.fn();
    const unsubscribe = rooms.subscribe(listener);
    engine.applyHostCommand.mockImplementationOnce(state => unchanged(state));
    expect(host(rooms, { type: 'game.start', commandId: 'noop' })).toEqual({ ok: true });
    engine.applyHostCommand.mockReturnValueOnce({ ok: false, error: { code: 'INVALID_STATE', message: 'Refused' } });
    expect(host(rooms, { type: 'game.start', commandId: 'bad' })).toMatchObject({ error: { code: 'INVALID_STATE' } });
    expect(store.saveRoom).not.toHaveBeenCalled(); expect(listener).not.toHaveBeenCalled();
    unsubscribe();
    rooms.subscribe(() => { throw new Error('Broken subscriber'); });
    const survivor = vi.fn(); rooms.subscribe(survivor);
    expect(host(rooms, { type: 'game.start', commandId: 'good' }).ok).toBe(true);
    expect(survivor).toHaveBeenCalledOnce(); expect(listener).not.toHaveBeenCalled();
  });

  it('guards recursive mutations during a save without losing the outer mutation', () => {
    const { rooms, store, saved } = setup();
    store.saveRoom.mockImplementation(state => {
      expect(host(rooms, { type: 'game.start', commandId: 'recursive' })).toMatchObject({ error: { code: 'CONFLICT' } });
      saved.set(state.roomCode, structuredClone(state));
    });
    expect(host(rooms, { type: 'game.start', commandId: 'outer' }).ok).toBe(true);
    expect(store.saveRoom).toHaveBeenCalledOnce();
  });

  it('resolves lineup reload through the content contract and returns INTERNAL on dependency failures', () => {
    const { rooms, engine, content } = setup();
    expect(host(rooms, { type: 'lineup.reload', commandId: 'reload' }).ok).toBe(true);
    expect(engine.applyHostCommand.mock.calls[0]![3].reloadedLineup).toEqual(content.resolveLineup.mock.results[0]!.value);
    content.resolveLineup.mockImplementationOnce(() => { throw new Error('Unreadable bank'); });
    expect(host(rooms, { type: 'lineup.reload', commandId: 'broken' })).toMatchObject({ error: { code: 'INTERNAL' } });
    expect(engine.applyHostCommand).toHaveBeenCalledOnce();
  });

  it('uses shared room codes, retries live collisions, merges settings and reads case-insensitively', () => {
    const existing = withTokens(); existing.roomCode = 'AAAAAA';
    const { rooms, engine, content } = setup([existing]);
    let draws = 0;
    vi.mocked(randomInt).mockImplementationOnce((() => 0) as typeof randomInt);
    vi.mocked(randomInt).mockImplementation(((max: number) => { expect(max).toBe(ROOM_CODE_ALPHABET.length); return draws++ < 5 ? 0 : 1; }) as typeof randomInt);
    const created = dataOf(rooms.createRoom({ settings: { teamCapacity: 5 } }));
    expect(created.roomCode).toBe('BBBBBB');
    expect(rooms.getRoom(' bbbbbb ')!.settings.teamCapacity).toBe(5);
    expect(engine.createRoom.mock.calls[0]![0].lineup).toEqual(content.resolveLineup.mock.results[0]!.value);
    expect(rooms.publicRoom('bbbbbb')).toMatchObject({ ok: true, data: { roomCode: 'BBBBBB', teams: [], canCreateTeam: true } });
    expect(rooms.listRooms().rooms.map(room => room.roomCode)).toEqual(['AAAAAA', 'BBBBBB']);
    expect(rooms.publicRoom('ZZZZZZ')).toMatchObject({ error: { code: 'ROOM_NOT_FOUND' } });
    vi.mocked(randomInt).mockReset();
  });

  it('excludes roster tombstones and builds a host-only export from the projection contract', () => {
    const state = createResultsFixture();
    state.players['player-1']!.removedAt = FIXTURE_NOW;
    state.teams['team-6']!.deletedAt = FIXTURE_NOW;
    const { rooms, views } = setup([state]);
    expect(rooms.listRooms().rooms[0]).toMatchObject({ teamCount: 5, playerCount: 21 });
    expect(dataOf(rooms.publicRoom('ABC234')).teams).toHaveLength(5);
    const exported = dataOf(rooms.exportRoom('ABC234'));
    expect(exported.schemaVersion).toBe(1);
    expect(exported.room.role).toBe('host');
    expect(views.projectHost).toHaveBeenCalledOnce();
    expect(exported.scoreLedger[0]).toMatchObject({ questionId: state.history[0]!.questionId, attempt: 1, points: 200 });
    expect(exported.room.joinUrl).toBe('http://192.0.2.1:3000/play/ABC234');
    expect(rooms.exportRoom('ZZZZZZ')).toMatchObject({ error: { code: 'ROOM_NOT_FOUND' } });
  });
});

describe('credentials and presence', () => {
  it('issues fresh 256-bit tokens once, stores only hashes, and rejoins the same device as the same player', () => {
    const { rooms, engine, saved } = setup();
    const first = dataOf(rooms.join('abc234', { name: 'New guest', deviceId: 'new-device' }));
    const second = dataOf(rooms.join('ABC234', { name: 'New guest', deviceId: 'new-device' }));
    expect(first.playerId).toBe(second.playerId);
    expect(first.playerToken).not.toBe(second.playerToken);
    expect(Buffer.from(second.playerToken, 'base64url')).toHaveLength(32);
    expect(Object.keys(rooms.getRoom('ABC234')!.players)).toHaveLength(23);
    expect(saved.get('ABC234')!.players[first.playerId]!.tokenHash).toBe(hashToken(second.playerToken));
    expect(JSON.stringify([...saved.values()])).not.toContain(second.playerToken);
    expect(JSON.stringify(engine.registerPlayer.mock.calls)).not.toContain(second.playerToken);
  });

  it.each([`${BOT_DEVICE_ID_PREFIX}one`, 'BOT:one', 'guest-bot:one'])('derives the bot flag only from the case-sensitive prefix: %s', deviceId => {
    const { rooms, engine } = setup();
    expect(rooms.join('ABC234', { name: 'Guest', deviceId }).ok).toBe(true);
    expect(engine.registerPlayer.mock.calls[0]![1].isBot).toBe(deviceId.startsWith(BOT_DEVICE_ID_PREFIX));
    expect(rooms.join('ABC234', { name: 'Guest', deviceId, isBot: true } as never)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
  });

  it('reproduces rejoin links after restart, consumes them atomically, and rotates player credentials', () => {
    const d = setup();
    const command = { type: 'player.issueRejoin', commandId: 'one-time-link', playerId: 'player-1' } as const;
    const issued = dataOf(host(d.rooms, command)).rejoin!;
    expect(issued.expiresAt).toBe(FIXTURE_NOW + REJOIN_LIFETIME_MS);
    const token = parseRejoinToken(new URL(issued.rejoinUrl))!;
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(d.rooms.getRoom('ABC234')!.players['player-1']!.rejoin!.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify([...d.saved.values(), ...d.config.values(), d.engine.applyHostCommand.mock.calls])).not.toContain(token);
    d.runtime.close(); vi.advanceTimersByTime(2000);
    const restarted = createRuntime(d.dependencies); runtimes.push(restarted); restarted.rooms.restore();
    expect(dataOf(host(restarted.rooms, command)).rejoin).toEqual(issued);
    const replacement = dataOf(restarted.rooms.rejoin('abc234', { rejoinToken: token }));
    expect(replacement.playerId).toBe('player-1');
    expect(replacement.playerToken).not.toBe(playerToken('player-1'));
    expect(restarted.gateway.authenticate({ role: 'player', roomCode: 'ABC234', playerToken: playerToken('player-1') })).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    expect(restarted.gateway.authenticate({ role: 'player', roomCode: 'ABC234', playerToken: replacement.playerToken })).toMatchObject({ ok: true });
    expect(restarted.rooms.rejoin('ABC234', { rejoinToken: token })).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    expect(dataOf(host(restarted.rooms, command)).rejoin).toEqual(issued);
    expect(restarted.rooms.rejoin('ABC234', { rejoinToken: token })).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
  });

  it('does not consume a link or expose a new credential if save fails; expiry remains engine-owned', () => {
    const { rooms, store, engine } = setup();
    const link = dataOf(host(rooms, { type: 'player.issueRejoin', commandId: 'link', playerId: 'player-1' })).rejoin!;
    const token = parseRejoinToken(new URL(link.rejoinUrl))!;
    store.saveRoom.mockImplementationOnce(() => { throw new Error('Disk full'); });
    expect(rooms.rejoin('ABC234', { rejoinToken: token })).toMatchObject({ error: { code: 'INTERNAL' } });
    expect(rooms.getRoom('ABC234')!.players['player-1']!.rejoin).not.toBeNull();
    vi.advanceTimersByTime(REJOIN_LIFETIME_MS + 1);
    expect(rooms.rejoin('ABC234', { rejoinToken: token })).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    expect(engine.applySystemEvent.mock.lastCall?.[2].now).toBe(FIXTURE_NOW + REJOIN_LIFETIME_MS + 1);
  });

  it('keeps presence until the last socket leaves, publishes status, and passes presence to the engine', () => {
    const { rooms, engine, store } = setup();
    const snapshots: HostView[] = [];
    rooms.subscribe(() => snapshots.push(rooms.project({ role: 'host', roomCode: 'ABC234', sessionId: 'host-session' }) as HostView));
    rooms.setPresence('abc234', 'player-1', 'socket-a', true);
    rooms.setPresence('ABC234', 'player-1', 'socket-a', true);
    rooms.setPresence('ABC234', 'player-1', 'socket-b', true);
    rooms.setPresence('ABC234', 'player-1', 'socket-a', false);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]!.players[0]!.connected).toBe(true);
    expect(store.saveRoom).not.toHaveBeenCalled();
    host(rooms, { type: 'game.start', commandId: 'presence' });
    expect(engine.applyHostCommand.mock.lastCall![3].presence.isPlayerConnected('player-1')).toBe(true);
    rooms.setPresence('ABC234', 'player-1', 'socket-b', false);
    expect(snapshots.at(-1)!.players[0]!.connected).toBe(false);
    expect(snapshots.at(-1)!.version).toBe(29);
  });
});

describe('countdown scheduling', () => {
  function timerSetup() {
    const d = setup([withTokens(createBiddingFixture())]);
    expect(host(d.rooms, { type: 'game.start', commandId: 'arm' }).ok).toBe(true);
    return d;
  }

  it('has exactly one timer, fires at deadline plus grace, and supplies question/attempt/deadline', () => {
    const { rooms, engine, store } = timerSetup();
    expect(vi.getTimerCount()).toBe(1);
    host(rooms, { type: 'registration.set', commandId: 'unrelated', open: true });
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(29_999);
    expect(engine.applySystemEvent).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(engine.applySystemEvent).toHaveBeenCalledWith(expect.anything(), {
      type: 'countdown.expired', questionId: 'test-question-single-1', attempt: 1, deadlineAt: FIXTURE_NOW + 29_500,
    }, expect.objectContaining({ now: FIXTURE_NOW + 30_000 }));
    expect(store.saveRoom).toHaveBeenCalledTimes(3);
    expect(rooms.getRoom('ABC234')!.activeQuestion!.stage).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('re-arms on extend/resume, cancels on pause and close, and leaves a failed extension at its saved deadline', () => {
    const { rooms, engine, store } = timerSetup();
    const setTimer = (type: 'timer.extend' | 'timer.pause' | 'timer.resume' | 'bidding.close', timer: TimerState) => {
      engine.applyHostCommand.mockImplementationOnce((state, _command, _actor, ctx) => changed(state, ctx, next => { next.activeQuestion!.timer = timer; }));
      return host(rooms, { type, commandId: `${type}-${Date.now()}` });
    };
    setTimer('timer.extend', { status: 'running', durationMs: 30_000, deadlineAt: FIXTURE_NOW + 40_000 });
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(30_000); expect(engine.applySystemEvent).not.toHaveBeenCalled();
    setTimer('timer.pause', { status: 'paused', durationMs: 30_000, remainingMs: 10_000 });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000); expect(engine.applySystemEvent).not.toHaveBeenCalled();
    setTimer('timer.resume', { status: 'running', durationMs: 30_000, deadlineAt: Date.now() + 10_000 });
    expect(vi.getTimerCount()).toBe(1);
    store.saveRoom.mockImplementationOnce(() => { throw new Error('Disk full'); });
    expect(setTimer('timer.extend', { status: 'running', durationMs: 30_000, deadlineAt: Date.now() + 50_000 })).toMatchObject({ error: { code: 'INTERNAL' } });
    vi.advanceTimersByTime(10_500);
    expect(engine.applySystemEvent).toHaveBeenCalledOnce();
    setTimer('timer.resume', { status: 'running', durationMs: 30_000, deadlineAt: Date.now() + 10_000 });
    setTimer('bidding.close', { status: 'expired', durationMs: 30_000 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes an already-queued stale expiry to the engine without closing the newer question/attempt/deadline', () => {
    const schedule = vi.spyOn(globalThis, 'setTimeout');
    const { rooms, engine } = timerSetup();
    const stale = schedule.mock.calls[0]![0] as () => void;
    engine.applyHostCommand.mockImplementationOnce((state, _command, _actor, ctx) => changed(state, ctx, next => {
      next.activeQuestion!.questionId = 'test-question-single-2'; next.activeQuestion!.attempt = 2;
      next.activeQuestion!.timer = { status: 'running', durationMs: 30_000, deadlineAt: FIXTURE_NOW + 60_000 };
    }));
    host(rooms, { type: 'game.next', commandId: 'next-question' });
    stale();
    expect(engine.applySystemEvent.mock.lastCall![1]).toMatchObject({ questionId: 'test-question-single-1', attempt: 1, deadlineAt: FIXTURE_NOW + 29_500 });
    expect(rooms.getRoom('ABC234')!.activeQuestion!.stage).toBe('bidding');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(60_500);
    expect(rooms.getRoom('ABC234')!.activeQuestion!.stage).toBe('closed');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retries failed expiry saves without publishing the failed transition or leaking extra timers', () => {
    const { rooms, store } = timerSetup();
    const listener = vi.fn(); rooms.subscribe(listener);
    store.saveRoom.mockImplementationOnce(() => { throw new Error('Disk full'); });
    vi.advanceTimersByTime(30_000);
    expect(listener).not.toHaveBeenCalled();
    expect(rooms.getRoom('ABC234')!.activeQuestion!.stage).toBe('bidding');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(listener).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
  });

  it('restores all non-ended rooms through the engine, saves paused state, and arms only after resume', () => {
    const lobby = createLobbyFixture(); lobby.roomCode = 'BCD345';
    const ended = createFinishedFixture(); ended.roomCode = 'CDE456';
    const { rooms, engine, store, saved } = setup([createBiddingFixture(), lobby, ended]);
    vi.advanceTimersByTime(100_000);
    rooms.restore();
    expect(engine.applySystemEvent).toHaveBeenCalledTimes(2);
    expect(store.saveRoom).toHaveBeenCalledTimes(2);
    expect(saved.get('ABC234')!.activeQuestion!.timer).toEqual({ status: 'paused', durationMs: 30_000, remainingMs: 29_500 });
    expect(vi.getTimerCount()).toBe(0);
    engine.applyHostCommand.mockImplementationOnce((state, _command, _actor, ctx) => changed(state, ctx, next => {
      next.activeQuestion!.timer = { status: 'running', durationMs: 30_000, deadlineAt: ctx.now + 29_500 };
    }));
    host(rooms, { type: 'timer.resume', commandId: 'resume-after-restart' });
    expect(vi.getTimerCount()).toBe(1);
  });

  it('propagates startup persistence failures and closes all timers idempotently', () => {
    const { rooms, store, runtime, engine } = timerSetup();
    store.saveRoom.mockImplementationOnce(() => { throw new Error('Restore disk failure'); });
    expect(() => rooms.restore()).toThrow('Restore disk failure');
    expect(vi.getTimerCount()).toBe(0);
    host(rooms, { type: 'game.start', commandId: 'rearm' });
    expect(vi.getTimerCount()).toBe(1);
    runtime.close(); runtime.close();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(100_000);
    expect(engine.applySystemEvent).toHaveBeenCalledOnce();
    expect(host(rooms, { type: 'game.start', commandId: 'closed' })).toMatchObject({ error: { code: 'INTERNAL' } });
  });
});
