import { afterEach, describe, expect, it } from 'vitest';
import type { BotsResponse } from '../../../shared/src/index';
import { createBotsController } from './index';
import { createRoom, human, startServer } from '../../../simulator/test-support';
import { requestJson } from '../../../simulator/protocol';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

describe('composed server bot controller', () => {
  it('adds incrementally, forms six balanced teams, caps at capacity and removes every connected bot', async () => {
    const server = await startServer(); cleanups.push(server.close);
    const { host, hostToken, roomCode } = await createRoom(server.url); cleanups.push(() => host.stop());
    const endpoint = `${server.url}/api/rooms/${roomCode}/bots`;
    const first = await requestJson<BotsResponse>(endpoint, { method: 'POST', token: hostToken, body: { count: 10 } });
    const second = await requestJson<BotsResponse>(endpoint, { method: 'POST', token: hostToken, body: { count: 12 } });
    expect(first.playerIds).toHaveLength(10); expect(second.playerIds).toHaveLength(12);
    const view = await host.waitFor(view => view.players.length === 22 && view.players.every(player => player.teamId && player.connected));
    expect(view.players.every(player => player.isBot)).toBe(true);
    expect(new Set(view.players.map(player => player.name)).size).toBe(22);
    expect(view.teams.map(team => team.memberIds.length)).toEqual([4, 4, 4, 4, 3, 3]);
    const capped = await requestJson<BotsResponse>(endpoint, { method: 'POST', token: hostToken, body: { count: 80 } });
    expect(capped.playerIds).toHaveLength(2);
    expect((await requestJson<BotsResponse>(endpoint, { method: 'POST', token: hostToken, body: { count: 1 } })).playerIds).toEqual([]);
    const removed = await requestJson<BotsResponse>(endpoint, { method: 'DELETE', token: hostToken });
    expect(removed.playerIds).toHaveLength(24);
    await host.waitFor(view => view.players.length === 0);
  }, 30_000);

  it('fills around humans without moving them or claiming their captaincy and closes all sockets', async () => {
    const server = await startServer(); cleanups.push(server.close);
    const { host, roomCode } = await createRoom(server.url, { maxTeams: 2, teamCapacity: 4 }); cleanups.push(() => host.stop());
    const guest = await human(server.url, roomCode); cleanups.push(() => guest.session.stop());
    expect((await guest.session.send({ type: 'team.create', name: 'Human team' })).ok).toBe(true);
    const humanTeam = guest.session.view!.ownTeam!.teamId;
    const bots = createBotsController(); cleanups.push(() => bots.close());
    const results = await bots.add({ baseUrl: server.url, roomCode, count: 22, seed: 17 });
    expect(results.playerIds).toHaveLength(7);
    const ready = await host.waitFor(view => view.players.length === 8 && view.players.every(player => player.teamId));
    expect(ready.teams.find(team => team.id === humanTeam)).toMatchObject({ captainId: guest.playerId, memberIds: expect.arrayContaining([guest.playerId]) });
    await bots.close(); await bots.close();
    const closed = await host.waitFor(view => view.players.filter(player => player.isBot).every(player => !player.connected));
    expect(closed.players.find(player => player.id === guest.playerId)?.connected).toBe(true);
    await expect(bots.add({ baseUrl: server.url, roomCode, count: 1 })).rejects.toThrow('closed');
  }, 30_000);

  it('serializes overlapping additions and cancels an in-flight addition on removal', async () => {
    const server = await startServer(); cleanups.push(server.close);
    const { host, roomCode } = await createRoom(server.url); cleanups.push(() => host.stop());
    const bots = createBotsController(); cleanups.push(() => bots.close());
    const [first, second] = await Promise.all([
      bots.add({ baseUrl: server.url, roomCode, count: 4 }), bots.add({ baseUrl: server.url, roomCode, count: 4 }),
    ]);
    expect(new Set([...first.playerIds, ...second.playerIds]).size).toBe(8);
    const adding = bots.add({ baseUrl: server.url, roomCode, count: 16 });
    const settled = adding.catch(error => error as unknown);
    const removed = await bots.remove(roomCode);
    await settled;
    expect(removed.playerIds.length).toBeGreaterThanOrEqual(8);
    await host.waitFor(view => view.players.every(player => !player.connected));
  }, 30_000);
});
