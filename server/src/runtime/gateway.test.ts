import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Ack, AppError, Notice, PlayerView, RoomView } from '../../../shared/src/index';
import { createBiddingFixture } from '../testing/fixtures';
import { createRuntime } from './index';
import { COMMAND_BURST, COMMANDS_PER_SECOND } from './gateway';
import { changed, dataOf, doubles, HOST_TOKEN, playerToken, unchanged, withTokens } from './testing';

interface Client { socket: Socket; states: RoomView[]; notices: Notice[] }
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); vi.restoreAllMocks(); });

function untilState(client: Client, predicate: (state: RoomView) => boolean): Promise<RoomView> {
  const latest = client.states.at(-1);
  if (latest && predicate(latest)) return Promise.resolve(latest);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { client.socket.off('state', listener); reject(new Error('State delivery timed out')); }, 2000);
    function listener(state: RoomView) {
      if (!predicate(state)) return;
      clearTimeout(timeout); client.socket.off('state', listener); resolve(state);
    }
    client.socket.on('state', listener);
  });
}
function command(client: Client, event: 'host:command' | 'player:command', payload: unknown): Promise<Ack> {
  return new Promise((resolve, reject) => {
    client.socket.timeout(2000).emit(event, payload, (error: Error | null, ack: Ack) => error ? reject(error) : resolve(ack));
  });
}
function sync(client: Client): Promise<number> {
  return new Promise((resolve, reject) => {
    client.socket.timeout(2000).emit('time:sync', (error: Error | null, now: number) => error ? reject(error) : resolve(now));
  });
}
async function setup() {
  const d = doubles([withTokens(createBiddingFixture())]);
  const runtime = createRuntime(d.dependencies);
  runtime.rooms.restore();
  const server = createServer();
  runtime.gateway.attach(server);
  const closed = new Promise<void>(resolve => server.once('close', resolve));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const clients: Client[] = [];
  cleanups.push(async () => {
    for (const client of clients) client.socket.disconnect();
    runtime.close();
    await closed;
  });
  function make(auth: unknown): Client {
    const socket = io(url, { transports: ['websocket'], autoConnect: false, reconnection: false, forceNew: true, auth: auth as object });
    const client: Client = { socket, states: [], notices: [] };
    socket.on('state', state => client.states.push(state));
    socket.on('notice', notice => client.notices.push(notice));
    clients.push(client);
    return client;
  }
  async function connect(auth: unknown): Promise<Client> {
    const client = make(auth);
    const first = untilState(client, () => true);
    client.socket.connect();
    await first;
    return client;
  }
  const connectHost = () => connect({ role: 'host', roomCode: 'abc234', hostToken: HOST_TOKEN });
  const connectDisplay = () => connect({ role: 'display', roomCode: 'ABC234' });
  const connectPlayer = (id: string) => connect({ role: 'player', roomCode: 'ABC234', playerToken: playerToken(id) });
  return { ...d, runtime, rooms: runtime.rooms, server, make, connect, connectHost, connectDisplay, connectPlayer };
}

describe('real Socket.IO gateway', () => {
  it('refuses malformed handshakes, unknown rooms and bad credentials before sending any state', async () => {
    const { make, auth } = await setup();
    const cases: [unknown, AppError['code']][] = [
      [{ role: 'host', roomCode: 'ABC234' }, 'BAD_REQUEST'],
      [{ role: 'display', roomCode: 'ABC234', hostToken: HOST_TOKEN }, 'BAD_REQUEST'],
      [{ role: 'display', roomCode: 'ZZZZZZ' }, 'ROOM_NOT_FOUND'],
      [{ role: 'host', roomCode: 'ABC234', hostToken: 'invalid-token-long-enough-for-schema' }, 'UNAUTHORIZED'],
      [{ role: 'player', roomCode: 'ABC234', playerToken: 'invalid-token-long-enough-for-schema' }, 'UNAUTHORIZED'],
      [{ role: 'player', roomCode: 'ABC234', playerToken: HOST_TOKEN }, 'UNAUTHORIZED'],
    ];
    for (const [credential, code] of cases) {
      const client = make(credential);
      const refused = new Promise<Error & { data?: AppError }>(resolve => client.socket.once('connect_error', resolve));
      client.socket.connect();
      expect((await refused).data?.code).toBe(code);
      expect(client.states).toHaveLength(0);
      expect(client.socket.connected).toBe(false);
    }
    expect(auth.verify).toHaveBeenCalledWith('invalid-token-long-enough-for-schema');
  });

  it('projects every recipient independently, preserves team secrecy and reconnects with one complete state', async () => {
    const { rooms, connectHost, connectDisplay, connectPlayer } = await setup();
    const [host, display, teammate, otherTeam] = await Promise.all([
      connectHost(), connectDisplay(), connectPlayer('player-2'), connectPlayer('player-10'),
    ]);
    expect(host.states.at(-1)!.role).toBe('host');
    expect(display.states.at(-1)!.role).toBe('display');
    expect((teammate.states.at(-1) as PlayerView).ownTeam).toMatchObject({ teamId: 'team-1', lockedBid: { amountCents: 900 }, suggestions: [{ playerId: 'player-2' }] });
    expect((otherTeam.states.at(-1) as PlayerView).ownTeam).toMatchObject({ teamId: 'team-3', suggestions: [{ playerId: 'player-10' }] });
    for (const client of [teammate, otherTeam, display]) {
      const serialized = JSON.stringify(client.states);
      expect(serialized).not.toMatch(/priceCents|sourceUrl|tokenHash|deviceId|auditLog|lineup/);
      expect(client.states.every(state => state.role === (client === display ? 'display' : 'player'))).toBe(true);
    }
    expect(JSON.stringify((teammate.states.at(-1) as PlayerView).ownTeam)).not.toContain('player-10');
    expect(JSON.stringify((otherTeam.states.at(-1) as PlayerView).ownTeam)).not.toContain('player-2');
    expect(JSON.stringify(host.states)).not.toContain('suggestions');
    const roomCopies = vi.spyOn(rooms, 'getRoom');
    await expect(command(host, 'host:command', { type: 'registration.set', commandId: 'update', open: true })).resolves.toEqual({ ok: true });
    await Promise.all([host, display, teammate, otherTeam].map(client => untilState(client, state => state.registrationOpen)));
    expect(roomCopies).toHaveBeenCalledTimes(1);
    roomCopies.mockRestore();
    teammate.socket.disconnect();
    const replacement = await connectPlayer('player-2');
    expect(replacement.states).toHaveLength(1);
    expect(replacement.states[0]).toMatchObject({ version: rooms.getRoom('ABC234')!.version, registrationOpen: true, role: 'player', playerId: 'player-2', ownTeam: { teamId: 'team-1' } });
    expect(replacement.states[0]!.players).toHaveLength(22);
  });

  it('acknowledges commands, enforces roles and strict payloads, and binds player commands to identity', async () => {
    const { engine, connectHost, connectDisplay, connectPlayer } = await setup();
    const [host, display, player] = await Promise.all([connectHost(), connectDisplay(), connectPlayer('player-2')]);
    const start = { type: 'game.start', commandId: 'start' };
    const bid = { type: 'bid.submit', commandId: 'bid', value: { kind: 'price', amountCents: 999 } };
    for (const client of [display, player]) expect(await command(client, 'host:command', start)).toMatchObject({ error: { code: 'FORBIDDEN' } });
    for (const client of [display, host]) expect(await command(client, 'player:command', bid)).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(await command(player, 'player:command', { ...bid, playerId: 'player-1' })).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect(await command(player, 'player:command', { ...bid, value: { kind: 'price', amountCents: 1.5 } })).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect(await command(host, 'host:command', { type: 'game.start' })).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect(await command(host, 'host:command', null)).toMatchObject({ error: { code: 'BAD_REQUEST' } });
    expect(engine.applyHostCommand).not.toHaveBeenCalled();
    expect(engine.applyPlayerCommand).not.toHaveBeenCalled();
    expect(await command(player, 'player:command', bid)).toEqual({ ok: true });
    expect(engine.applyPlayerCommand.mock.lastCall![1]).toBe('player-2');
    expect(await command(host, 'host:command', start)).toEqual({ ok: true });
    expect(engine.applyHostCommand.mock.lastCall![2]).toEqual({ sessionId: 'host-session' });
    engine.applyPlayerCommand.mockImplementationOnce(() => { throw new Error('Engine failure'); });
    expect(await command(player, 'player:command', { ...bid, commandId: 'failure' })).toMatchObject({ error: { code: 'INTERNAL' } });
    // Clients omitting the acknowledgement callback cannot crash the gateway.
    player.socket.emit('player:command', null);
    const before = Date.now(); const serverNow = await sync(player);
    expect(serverNow).toBeGreaterThanOrEqual(before); expect(serverNow).toBeLessThanOrEqual(Date.now());
  });

  it('routes every notice audience exactly, including team-only suggestions and display-only reloads', async () => {
    const { engine, connectHost, connectDisplay, connectPlayer } = await setup();
    const [host, display, teammate, otherTeam] = await Promise.all([connectHost(), connectDisplay(), connectPlayer('player-2'), connectPlayer('player-10')]);
    engine.applyHostCommand.mockImplementationOnce((state, _command, _actor, ctx) => changed(state, ctx, undefined, [
      { id: 'room', at: ctx.now, audience: { kind: 'room' }, event: { type: 'game.started' } },
      { id: 'host', at: ctx.now, audience: { kind: 'host' }, event: { type: 'game.started' } },
      { id: 'display', at: ctx.now, audience: { kind: 'display' }, event: { type: 'display.reload' } },
      { id: 'team', at: ctx.now, audience: { kind: 'team', teamId: 'team-1' }, event: { type: 'suggestion.received', questionId: 'q', playerId: 'player-2' } },
      { id: 'player', at: ctx.now, audience: { kind: 'player', playerId: 'player-10' }, event: { type: 'game.started' } },
    ]));
    expect(await command(host, 'host:command', { type: 'game.start', commandId: 'notices' })).toEqual({ ok: true });
    await Promise.all([host, display, teammate, otherTeam].map(sync));
    expect(host.notices.map(notice => notice.id)).toEqual(['room', 'host']);
    expect(display.notices.map(notice => notice.id)).toEqual(['room', 'display']);
    expect(teammate.notices.map(notice => notice.id)).toEqual(['room', 'team']);
    expect(otherTeam.notices.map(notice => notice.id)).toEqual(['room', 'player']);
    expect(await command(host, 'host:command', { type: 'display.reload', commandId: 'reload' })).toEqual({ ok: true });
    await Promise.all([host, display, teammate, otherTeam].map(sync));
    expect(display.notices.at(-1)!.event.type).toBe('display.reload');
    expect(host.notices).toHaveLength(2); expect(teammate.notices).toHaveLength(2); expect(otherTeam.notices).toHaveLength(2);
  });

  it('keeps multiple-socket presence and disconnects every removed or rotated player socket', async () => {
    const { rooms, connectHost, connectPlayer } = await setup();
    const host = await connectHost();
    const [one, two] = await Promise.all([connectPlayer('player-2'), connectPlayer('player-2')]);
    const isConnected = (state: RoomView, value: boolean) => state.role === 'host' && state.players.find(player => player.id === 'player-2')!.connected === value;
    await untilState(host, state => isConnected(state, true));
    one.socket.disconnect(); await sync(two); await sync(host);
    expect(isConnected(host.states.at(-1)!, true)).toBe(true);
    const lastLeft = untilState(host, state => isConnected(state, false)); two.socket.disconnect(); await lastLeft;
    const [three, four] = await Promise.all([connectPlayer('player-2'), connectPlayer('player-2')]);
    const disconnected = Promise.all([three, four].map(client => new Promise<void>(resolve => client.socket.once('disconnect', () => resolve()))));
    expect(await command(host, 'host:command', { type: 'player.remove', playerId: 'player-2', commandId: 'remove' })).toEqual({ ok: true });
    await disconnected;
    const removedVersion = rooms.getRoom('ABC234')!.version;
    expect(three.states.at(-1)!.version).toBeLessThan(removedVersion);
    expect(four.states.at(-1)!.version).toBeLessThan(removedVersion);
    const remaining = await connectPlayer('player-10');
    const rotated = new Promise<void>(resolve => remaining.socket.once('disconnect', () => resolve()));
    const newSession = dataOf(rooms.join('ABC234', { name: 'Existing', deviceId: 'fixture-device-10' }));
    expect(newSession.playerId).toBe('player-10');
    await rotated;
  });

  it('publishes nothing on a failed save and recovers on the next command', async () => {
    const { store, rooms, connectHost, connectDisplay } = await setup();
    const [host, display] = await Promise.all([connectHost(), connectDisplay()]);
    const counts = [host.states.length, display.states.length];
    const version = rooms.getRoom('ABC234')!.version;
    store.saveRoom.mockImplementationOnce(() => { throw new Error('Disk unavailable'); });
    const change = { type: 'registration.set', commandId: 'durable', open: true };
    expect(await command(host, 'host:command', change)).toMatchObject({ error: { code: 'INTERNAL' } });
    await Promise.all([host, display].map(sync));
    expect([host.states.length, display.states.length]).toEqual(counts);
    expect(await command(host, 'host:command', change)).toEqual({ ok: true });
    await untilState(display, state => state.version === version + 1);
  });

  it('limits one hostile socket with a refilling bucket while keeping other sockets independent', async () => {
    const { engine, connectHost, connectPlayer } = await setup();
    const [host, player] = await Promise.all([connectHost(), connectPlayer('player-2')]);
    engine.applyPlayerCommand.mockImplementation(state => unchanged(state));
    let clock = 100;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    // Establish the connection with the mocked monotonic clock too, so its bucket has a known origin.
    const hostile = await connectPlayer('player-10');
    const replies = await Promise.all(Array.from({ length: COMMAND_BURST + 5 }, (_, i) => command(hostile, 'player:command', { type: 'team.leave', commandId: `flood-${i}` })));
    expect(replies.filter(reply => reply.ok)).toHaveLength(COMMAND_BURST);
    expect(replies.filter(reply => !reply.ok).every(reply => !reply.ok && reply.error.code === 'RATE_LIMITED')).toBe(true);
    expect(await command(player, 'player:command', { type: 'team.leave', commandId: 'normal' })).toEqual({ ok: true });
    expect(await command(host, 'host:command', { type: 'game.start', commandId: 'host-normal' })).toEqual({ ok: true });
    clock += 1000 / COMMANDS_PER_SECOND;
    expect(await command(hostile, 'player:command', { type: 'team.leave', commandId: 'refilled' })).toEqual({ ok: true });
    expect(await command(hostile, 'player:command', { type: 'team.leave', commandId: 'empty-again' })).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(await sync(hostile)).toBeTypeOf('number');
  });

  it('accepts 22 simultaneous bids and delivers a host change to 30 real clients in under a second', async () => {
    const { rooms, connectHost, connectDisplay, connectPlayer, engine } = await setup();
    const host = await connectHost();
    const players = await Promise.all(Array.from({ length: 22 }, (_, i) => connectPlayer(`player-${i + 1}`)));
    const displays = await Promise.all(Array.from({ length: 7 }, () => connectDisplay()));
    const all = [host, ...players, ...displays];
    const start = performance.now();
    const bids = await Promise.all(players.map((client, i) => command(client, 'player:command', {
      type: 'bid.submit', commandId: `party-bid-${i}`, value: { kind: 'price', amountCents: 1000 + i },
    })));
    expect(bids.every(ack => ack.ok)).toBe(true);
    expect(engine.applyPlayerCommand).toHaveBeenCalledTimes(22);
    expect(performance.now() - start).toBeLessThan(1000);
    const version = rooms.getRoom('ABC234')!.version + 1;
    const delivered = Promise.all(all.map(client => untilState(client, state => state.version === version)));
    const commandAt = performance.now();
    expect(await command(host, 'host:command', { type: 'registration.set', commandId: 'thirty-clients', open: true })).toEqual({ ok: true });
    const snapshots = await delivered;
    expect(performance.now() - commandAt).toBeLessThan(1000);
    expect(snapshots).toHaveLength(30);
    expect(snapshots.every(state => state.version === version && state.registrationOpen)).toBe(true);
    expect(snapshots[0]!.role).toBe('host');
    players.forEach((client, i) => expect(client.states.at(-1)).toMatchObject({ role: 'player', playerId: `player-${i + 1}` }));
  });

  it('closes the server and sockets, prevents reattachment, and never falls back on projection errors', async () => {
    const { runtime, server, connectHost, connectDisplay, views } = await setup();
    runtime.gateway.attach(server);
    expect(() => runtime.gateway.attach(createServer())).toThrow('already attached');
    const [host, display] = await Promise.all([connectHost(), connectDisplay()]);
    views.projectDisplay.mockImplementationOnce(() => { throw new Error('Projection broken'); });
    const displayGone = new Promise<void>(resolve => display.socket.once('disconnect', () => resolve()));
    const before = display.states.length;
    await command(host, 'host:command', { type: 'game.start', commandId: 'broken-projection' }); await displayGone;
    expect(display.states).toHaveLength(before);
    const hostGone = new Promise<void>(resolve => host.socket.once('disconnect', () => resolve()));
    runtime.close(); runtime.close(); await hostGone;
    expect(server.listening).toBe(false);
    expect(() => runtime.gateway.attach(server)).toThrow('closed');
    expect(runtime.gateway.authenticate({ role: 'display', roomCode: 'ABC234' })).toMatchObject({ error: { code: 'INTERNAL' } });
  });
});
