import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { createSession, useDisplaySession, useHostSession, usePlayerSession, type HostCommandInput, type PlayerCommandInput } from './session';
import { createCredentialStore, STORAGE_WARNING } from './storage';
import { createRestClient } from './rest';
import { displayView, fakeFetch, hostView, playerView, socketHarness, TEST_TOKEN } from './testing/fakes';

afterEach(() => { vi.useRealTimers(); localStorage.clear(); });
describe('socket session', () => {
  it.each(['display', 'host', 'player'] as const)('normalises room codes for direct %s callers across reconnects', async role => {
    vi.useFakeTimers();
    const harness = socketHarness();
    const roomCode = ' abc234 ';
    const auth = role === 'host' ? { role, roomCode, hostToken: TEST_TOKEN }
      : role === 'player' ? { role, roomCode, playerToken: TEST_TOKEN } : { role, roomCode };
    const session = createSession(role, auth, { socketFactory: harness.factory, random: () => 1 });
    const view = role === 'host' ? hostView() : role === 'player' ? playerView() : displayView();
    try {
      session.start();
      const first = harness.sockets[0]!;
      expect(harness.auths[0]).toEqual({ ...auth, roomCode: 'ABC234' });
      expect(auth.roomCode).toBe(roomCode);
      first.establish(); first.serverEmit('state', view);
      expect(session.getSnapshot()).toMatchObject({ status: 'live', view, connectionEpoch: 1 });
      first.drop();
      await vi.advanceTimersByTimeAsync(500);
      const second = harness.sockets[1]!;
      expect(harness.auths[1]).toEqual({ ...auth, roomCode: 'ABC234' });
      second.establish(); second.serverEmit('state', view);
      expect(session.getSnapshot()).toMatchObject({ status: 'live', view, connectionEpoch: 2 });
      await vi.advanceTimersByTimeAsync(12_000);
      expect(harness.sockets).toHaveLength(2);
      expect(session.getSnapshot().status).toBe('live');
    } finally { session.stop(); }
  });
  it('replaces complete views, accepts equal versions and rejects older or wrong-role/room views', () => {
    const harness = socketHarness(); const session = createSession('display', { role: 'display', roomCode: 'ABC234' }, { socketFactory: harness.factory }); session.start(); const socket = harness.sockets[0]!;
    socket.establish(); expect(session.getSnapshot().status).toBe('connecting');
    socket.serverEmit('state', displayView({ version: 3, players: [{ id: 'p', name: 'A', teamId: null, isBot: false }] }));
    socket.serverEmit('state', displayView({ version: 2 })); expect(session.getSnapshot().view?.players).toHaveLength(1);
    const replacement = displayView({ version: 3 }); socket.serverEmit('state', replacement); expect(session.getSnapshot().view).toBe(replacement);
    socket.serverEmit('state', playerView({ version: 9 })); socket.serverEmit('state', displayView({ version: 9, roomCode: 'XYZ234' })); expect(session.getSnapshot().view).toBe(replacement);
    const notice = vi.fn(); const unsubscribe = session.subscribeNotices(notice);
    socket.serverEmit('notice', { id: 'n', at: 1, audience: { kind: 'room' }, event: { type: 'game.started' } }); expect(notice).toHaveBeenCalledOnce(); unsubscribe();
    session.stop(); expect(socket.handlers.get('state')?.size).toBe(0);
  });
  it('retries an unacknowledged command with the SAME id and payload only after a fresh reconnect snapshot', async () => {
    vi.useFakeTimers(); const harness = socketHarness(); let id = 0;
    const session = createSession('player', { role: 'player', roomCode: 'ABC234', playerToken: TEST_TOKEN }, { socketFactory: harness.factory, createId: () => `command-${++id}`, random: () => 1 }); session.start(); const first = harness.sockets[0]!; first.establish(); first.serverEmit('state', playerView());
    const input: PlayerCommandInput = { type: 'suggestion.set', value: { kind: 'price', amountCents: 1234 } }; const promise = session.send(input); input.value = { kind: 'price', amountCents: 9876 };
    const original = first.commands[0]!.args[0]; first.drop(); expect(session.getSnapshot().status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(500); const second = harness.sockets[1]!; second.establish(); expect(second.commands).toHaveLength(0);
    second.serverEmit('state', playerView()); expect(second.commands[0]!.args[0]).toEqual(original); expect(id).toBe(1);
    second.serverEmit('state', playerView({ version: 2 })); expect(second.commands).toHaveLength(1);
    second.acknowledge(0); await expect(promise).resolves.toEqual({ ok: true }); expect(session.getSnapshot().pendingCount).toBe(0);
    session.stop();
  });
  it('queues while disconnected, retries lost acknowledgements on an otherwise live socket and resolves explicit cancellation', async () => {
    vi.useFakeTimers(); const harness = socketHarness(); const session = createSession('host', { role: 'host', roomCode: 'ABC234', hostToken: TEST_TOKEN }, { socketFactory: harness.factory, acknowledgementTimeoutMs: 1000, random: () => 1 }); session.start();
    const pending = session.send({ type: 'game.start' }); const socket = harness.sockets[0]!; socket.establish(); socket.serverEmit('state', hostView()); expect(socket.commands).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1500); const second = harness.sockets[1]!; second.establish(); second.serverEmit('state', hostView()); expect(second.commands[0]?.args[0]).toEqual(socket.commands[0]?.args[0]);
    session.stop(); await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
  });
  it('reconnects without an attempt limit, promptly on visibility/network wake, even for a stale connected socket', async () => {
    vi.useFakeTimers(); const harness = socketHarness(); const session = createSession('display', { role: 'display', roomCode: 'ABC234' }, { socketFactory: harness.factory, random: () => 1, retryMaxMs: 1000 }); session.start();
    for (let attempt = 0; attempt < 25; attempt++) { harness.sockets.at(-1)!.serverEmit('connect_error', new Error('offline')); await vi.advanceTimersByTimeAsync(1000); }
    expect(harness.sockets.length).toBe(26);
    window.dispatchEvent(new Event('online')); expect(harness.sockets.length).toBe(27);
    const current = harness.sockets.at(-1)!; current.establish(); current.serverEmit('state', displayView()); expect(session.getSnapshot().status).toBe('live');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); expect(harness.sockets.length).toBe(28); expect(session.getSnapshot().status).toBe('reconnecting');
    session.stop(); window.dispatchEvent(new Event('online')); expect(harness.sockets.length).toBe(28);
  });
  it('clears refused credentials, stops retrying and resolves pending commands with the refusal', async () => {
    vi.useFakeTimers(); const store = createCredentialStore(); store.setPlayer('abc234', { playerId: 'p', playerToken: TEST_TOKEN }); const device = store.getDeviceId('ABC234'); const harness = socketHarness();
    const session = createSession('player', { role: 'player', roomCode: 'ABC234', playerToken: TEST_TOKEN }, { credentials: store, socketFactory: harness.factory }); session.start(); const pending = session.send({ type: 'team.leave' });
    harness.sockets[0]!.serverEmit('connect_error', Object.assign(new Error('no'), { data: { error: { code: 'UNAUTHORIZED', message: 'Player removed.' } } }));
    expect(session.getSnapshot()).toMatchObject({ status: 'refused', reason: { message: 'Player removed.' }, view: null }); expect(store.getPlayer('ABC234')).toBeNull(); expect(store.getDeviceId('ABC234')).toBe(device);
    await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } }); await vi.advanceTimersByTimeAsync(60000); expect(harness.sockets).toHaveLength(1); session.stop();
  });
  it.each(['host', 'player'] as const)('retries a refused %s socket with the replacement credential and ignores later old-token refusals', async role => {
    const store = createCredentialStore({ storage: null }); const harness = socketHarness();
    const roomCode = 'ABC234'; const replacement = `${TEST_TOKEN}-new`;
    const auth = role === 'host' ? { role, roomCode, hostToken: TEST_TOKEN } : { role, roomCode, playerToken: TEST_TOKEN };
    if (role === 'host') { store.setHostToken(TEST_TOKEN); store.setHostToken(TEST_TOKEN, roomCode); }
    else store.setPlayer(roomCode, { playerId: 'p', playerToken: TEST_TOKEN });
    const session = createSession(role, auth, { credentials: store, socketFactory: harness.factory });
    session.start(); const old = harness.sockets[0]!; old.establish(); old.serverEmit('state', role === 'host' ? hostView() : playerView());
    const pending = session.send(role === 'host' ? { type: 'game.start' } : { type: 'team.leave' });
    // Login updates the global host token while the room still holds the old copy.
    if (role === 'host') store.setHostToken(replacement);
    else store.setPlayer(roomCode, { playerId: 'p', playerToken: replacement });
    old.serverEmit('connect_error', Object.assign(new Error('Expired.'), { data: { code: 'UNAUTHORIZED', message: 'Expired.' } }));
    expect(harness.auths.at(-1)).toEqual(role === 'host' ? { role, roomCode, hostToken: replacement } : { role, roomCode, playerToken: replacement });
    const current = harness.sockets.at(-1)!; expect(current).not.toBe(old); current.establish(); current.serverEmit('state', role === 'host' ? hostView() : playerView());
    expect(session.getSnapshot().status).toBe('live'); expect(current.commands).toHaveLength(1);
    old.acknowledge(0, { ok: false, error: { code: 'UNAUTHORIZED', message: 'Old command refused.' } });
    expect(session.getSnapshot().pendingCount).toBe(1);
    current.acknowledge(0); await expect(pending).resolves.toEqual({ ok: true });
    expect(session.getSnapshot().status).toBe('live'); expect(current.disconnectCount).toBe(0);
    expect(role === 'host' ? store.getHostToken() : store.getPlayer(roomCode)?.playerToken).toBe(replacement);
    // The replacement itself must still be cleared if the server rejects it.
    current.serverEmit('connect_error', Object.assign(new Error('Refused.'), { data: { code: 'FORBIDDEN', message: 'Refused.' } }));
    expect(session.getSnapshot().status).toBe('refused');
    expect(role === 'host' ? store.getHostToken() : store.getPlayer(roomCode)).toBeNull();
    session.stop();
  });
});
describe('credentials and role hooks', () => {
  describe.each(['host', 'player'] as const)('%s credential replacement', role => {
    it.each(['replacement-first', 'refusal-first'] as const)('reconnects with the new token when %s', order => {
      const store = createCredentialStore({ storage: null }); const harness = socketHarness();
      const roomCode = 'ABC234'; const replacement = `${TEST_TOKEN}-new`;
      const save = (token: string) => {
        if (role === 'host') { store.setHostToken(token); store.setHostToken(token, roomCode); }
        else store.setPlayer(roomCode, { playerId: 'p', playerToken: token });
      };
      const read = () => role === 'host' ? store.getHostToken(roomCode) : store.getPlayer(roomCode)?.playerToken ?? null;
      save(TEST_TOKEN);
      const useSession = role === 'host' ? useHostSession : usePlayerSession;
      const hook = renderHook(() => useSession(roomCode, { credentials: store, socketFactory: harness.factory }));
      const old = harness.sockets[0]!;
      const refuse = () => old.serverEmit('connect_error', Object.assign(new Error('Expired.'), { data: { code: 'UNAUTHORIZED', message: 'Expired.' } }));
      if (order === 'replacement-first') {
        // Both events arrive before React can replace and clean up the old session.
        act(() => { save(replacement); refuse(); });
      } else {
        act(refuse);
        expect(read()).toBeNull(); expect(hook.result.current.needsCredentials).toBe(true);
        act(() => save(replacement));
      }
      expect(read()).toBe(replacement); expect(hook.result.current.needsCredentials).toBe(false);
      expect(harness.auths.at(-1)).toEqual(role === 'host' ? { role, roomCode, hostToken: replacement } : { role, roomCode, playerToken: replacement });
      act(() => { const current = harness.sockets.at(-1)!; current.establish(); current.serverEmit('state', role === 'host' ? hostView() : playerView()); });
      expect(hook.result.current.status).toBe('live'); expect(hook.result.current.reason).toBeNull();
      hook.unmount();
    });
  });
  it('persists separate room credentials and devices, resumes on mount without REST/name entry', () => {
    const store = createCredentialStore(); store.setPlayer('abc234', { playerId: 'p', playerToken: TEST_TOKEN }); const device = store.getDeviceId('abc234'); expect(store.getDeviceId('XYZ234')).not.toBe(device);
    const fresh = createCredentialStore(); expect(fresh.getDeviceId('ABC234')).toBe(device); const harness = socketHarness();
    const { result, unmount } = renderHook(() => usePlayerSession('abc234', { credentials: fresh, socketFactory: harness.factory })); expect(result.current.needsCredentials).toBe(false); expect(harness.auths[0]).toEqual({ role: 'player', roomCode: 'ABC234', playerToken: TEST_TOKEN }); unmount();
  });
  it('joins and rejoins through the canonical REST contract and returns to the form on refusal', async () => {
    const store = createCredentialStore({ storage: null, createId: () => 'device-1' }); const fake = fakeFetch(); const rest = createRestClient({ fetch: fake.fetcher, credentials: store }); const harness = socketHarness();
    const { result, unmount } = renderHook(() => usePlayerSession('ABC234', { credentials: store, socketFactory: harness.factory, rest })); expect(result.current.needsCredentials).toBe(true); expect(result.current.storageWarning).toBe(STORAGE_WARNING);
    fake.respond({ playerId: 'p', playerToken: TEST_TOKEN }); await act(async () => { await result.current.join('Chris'); }); expect(JSON.parse(fake.requests[0]!.init.body as string)).toEqual({ name: 'Chris', deviceId: 'device-1' }); expect(harness.sockets).toHaveLength(1);
    act(() => harness.sockets[0]!.serverEmit('connect_error', Object.assign(new Error('refused'), { data: { code: 'UNAUTHORIZED', message: 'Expired.' } }))); expect(result.current.needsCredentials).toBe(true); expect(result.current.reason?.message).toBe('Expired.');
    fake.respond({ playerId: 'p', playerToken: `${TEST_TOKEN}-new` }); await act(async () => { await result.current.rejoin({ search: '?rejoinToken=one-time' }); }); expect(store.getPlayer('ABC234')?.playerToken).toBe(`${TEST_TOKEN}-new`); unmount();
  });
  it('falls back to memory for blocked/quota storage, preserving sessions and exposing a warning', () => {
    const blocked = { getItem: () => { throw new Error('private'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 } satisfies Storage;
    const store = createCredentialStore({ storage: blocked }); store.setPlayer('ABC234', { playerId: 'p', playerToken: TEST_TOKEN }); expect(store.getPlayer('ABC234')?.playerId).toBe('p'); expect(store.warning).toBe(STORAGE_WARNING); store.clearPlayer('ABC234'); expect(store.getPlayer('ABC234')).toBeNull();
  });
  it('stores host credentials per room, exposes host acknowledgements and a read-only display hook', async () => {
    const store = createCredentialStore(); store.setHostToken(TEST_TOKEN); const harness = socketHarness(); const host = renderHook(() => useHostSession('ABC234', { credentials: store, socketFactory: harness.factory })); expect(store.getHostToken('ABC234')).toBe(TEST_TOKEN);
    const display = renderHook(() => useDisplaySession('ABC234', { socketFactory: harness.factory })); expect('send' in display.result.current).toBe(false);
    act(() => { harness.sockets[0]!.establish(); harness.sockets[0]!.serverEmit('state', hostView()); });
    let result: ReturnType<typeof host.result.current.send>; act(() => { result = host.result.current.send({ type: 'player.issueRejoin', playerId: 'p' }); }); act(() => harness.sockets[0]!.acknowledge(0, { ok: true, data: { rejoin: { playerId: 'p', rejoinUrl: 'http://party.test/play/ABC234?rejoinToken=x', expiresAt: 1 } } }));
    await expect(result!).resolves.toMatchObject({ ok: true, data: { rejoin: { playerId: 'p' } } });
    act(() => harness.sockets[0]!.serverEmit('connect_error', Object.assign(new Error('no'), { data: { code: 'UNAUTHORIZED', message: 'Expired' } })));
    await waitFor(() => expect(store.getHostToken()).toBeNull()); expect(store.getHostToken('ABC234')).toBeNull(); host.unmount(); display.unmount();
    expectTypeOf<HostCommandInput>().extract<{ type: 'game.start' }>().toEqualTypeOf<{ type: 'game.start' }>();
  });
});
