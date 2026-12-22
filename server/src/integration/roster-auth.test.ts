import { expect, it } from 'vitest';
import { hostCommandSchema } from '../../../shared/src/index';
import type { DisplayView, HostCommand, HostNetworkResponse, PublicRoomResponse } from '../../../shared/src/index';
import { GameHarness, Peer, commandId, present, success, teams } from './harness';
import type { Input } from './harness';
import { assertWireSecrecy } from './secrecy';

it('registers 22 devices into six capacity-limited teams, resumes a device and delivers roster changes to 30 clients within a second', async () => {
  const game = new GameHarness();
  try {
    await game.start();
    const display = await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    const { players, teamIds } = await teams(game, [4, 4, 4, 4, 3, 3]);
    const duplicate = await game.join(0);
    expect(duplicate.playerId).toBe(players[0]!.session.playerId);
    players[0]!.peer = await game.player(duplicate);
    await game.host.waitFor(view => view.version >= players[0]!.peer.view.version);
    expect(game.host.view.players).toHaveLength(22);
    expect(await players[21]!.peer.player({ type: 'team.join', teamId: teamIds[0]! })).toMatchObject({ ok: false, error: { code: 'TEAM_FULL' } });
    expect(await game.host.host({ type: 'player.move', playerId: players[21]!.session.playerId, teamId: teamIds[0]! })).toMatchObject({ ok: false, error: { code: 'TEAM_FULL' } });
    expect(await players[21]!.peer.player({ type: 'team.create', name: 'Seventh team' })).toMatchObject({ ok: false, error: { code: 'TEAM_LIMIT_REACHED' } });
    expect(await game.host.host({ type: 'team.create', name: 'Seventh team' })).toMatchObject({ ok: false, error: { code: 'TEAM_LIMIT_REACHED' } });
    const publicRoom = await game.json<PublicRoomResponse>('GET', `/api/rooms/${game.roomCode.toLowerCase()}/public`);
    expect(publicRoom).toMatchObject({ canCreateTeam: false, teams: teamIds.map((id, index) => ({ id, freeSeats: index < 4 ? 0 : 1 })) });
    for (let index = 0; index < 6; index++) await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    const live = game.peers.filter(peer => peer.socket.connected);
    expect(live).toHaveLength(30);
    const before = game.host.view.version;
    const started = performance.now();
    const received = Promise.all(live.map(async peer => {
      await peer.waitFor(view => view.version > before && view.teams[0]?.name === 'Sleigh Squad', 1000);
      return performance.now() - started;
    }));
    success(await game.host.host({ type: 'team.rename', teamId: teamIds[0]!, name: '  <Sleigh>  Squad\u0000 ' }));
    const latencies = await received;
    expect(Math.max(...latencies)).toBeLessThan(1000);
    for (const peer of live) {
      expect(peer.view.teams).toEqual(game.host.view.teams);
      expect(peer.view.players.map(({ id, name, teamId }) => ({ id, name, teamId }))).toEqual(game.host.view.players.map(({ id, name, teamId }) => ({ id, name, teamId })));
    }
    await game.command({ type: 'player.rename', playerId: players[2]!.session.playerId, name: 'Snow Guest' });
    for (const peer of live) expect(peer.view.players.find(player => player.id === players[2]!.session.playerId)?.name).toBe('Snow Guest');
    const network = await game.json<HostNetworkResponse>('GET', '/api/host/network', undefined, game.hostToken);
    expect(display.view.joinUrl).toBe(`${network.publicBaseUrl}/play/${game.roomCode}`);
    await game.command({ type: 'settings.update', patch: { publicBaseUrl: 'http://custom-party.example:4321/party' } });
    for (const peer of live) expect(peer.view.joinUrl).toBe(`http://custom-party.example:4321/party/play/${game.roomCode}`);
    assertWireSecrecy(game);
  } finally { await game.close(); }
}, 15000);

it('refuses every host command and route to players, displays and missing credentials; binds player actions to their authenticated identity', async () => {
  const game = new GameHarness();
  try {
    await game.start();
    const { players, captains, teamIds } = await teams(game, [2, 1]);
    const player = players[1]!.peer;
    const display = await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    const commands: Input<HostCommand>[] = [
      { type: 'settings.update', patch: { bidGraceMs: 10 } }, { type: 'registration.set', open: false },
      { type: 'team.create', name: 'Intruder' }, { type: 'team.rename', teamId: teamIds[0]!, name: 'Intruder' }, { type: 'team.delete', teamId: teamIds[0]! },
      { type: 'player.move', playerId: players[0]!.session.playerId, teamId: null }, { type: 'player.remove', playerId: players[0]!.session.playerId }, { type: 'player.rename', playerId: players[0]!.session.playerId, name: 'Intruder' },
      { type: 'captain.set', teamId: teamIds[0]!, playerId: players[1]!.session.playerId }, { type: 'player.issueRejoin', playerId: players[0]!.session.playerId },
      { type: 'lineup.reload' }, { type: 'lineup.move', questionId: game.bank.questions[0]!.id, toIndex: 1 },
      { type: 'lineup.reorder', questionIds: game.bank.questions.map(question => question.id) },
      { type: 'lineup.swap', questionId: game.bank.questions[0]!.id, backupQuestionId: game.bank.lineup.backups[0]! },
      { type: 'lineup.editProduct', productId: game.bank.products[0]!.id, patch: { name: 'Intruder' } },
      { type: 'lineup.editQuestion', questionId: game.bank.questions[0]!.id, patch: { title: 'Intruder' } },
      { type: 'game.start' }, { type: 'round.begin' }, { type: 'question.present' }, { type: 'question.presentNext' },
      { type: 'bidding.open' }, { type: 'timer.pause' }, { type: 'timer.resume' }, { type: 'timer.extend', seconds: 1 },
      { type: 'bidding.close' }, { type: 'bidding.reopen', seconds: 1 }, { type: 'bid.unlock', teamId: teamIds[0]! },
      { type: 'bids.reveal' }, { type: 'rebid.start' }, { type: 'price.reveal' }, { type: 'price.revealNext' },
      { type: 'results.show' }, { type: 'leaderboard.show' }, { type: 'game.next' },
      { type: 'question.invalidate', replaceWithBackup: true }, { type: 'score.adjust', teamId: teamIds[0]!, deltaPoints: 999, reason: 'Intruder' },
      { type: 'tiebreaker.start', place: 1 }, { type: 'final.start' }, { type: 'final.next' }, { type: 'game.end' },
      { type: 'game.reset', keepRoster: false }, { type: 'display.reload' },
    ];
    expect(commands.map(command => command.type).sort()).toEqual(hostCommandSchema.options.map(schema => schema.shape.type.value).sort());
    const before = await game.export();
    for (const command of commands) {
      expect(hostCommandSchema.safeParse({ ...command, commandId: commandId() }).success).toBe(true);
      for (const peer of [player, display]) expect(await peer.host(command), `${peer.auth.role}: ${command.type}`).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    // No-credential clients cannot establish a socket, so none of the command union is reachable.
    for (const auth of [{}, { role: 'host', roomCode: game.roomCode }, { role: 'host', roomCode: game.roomCode, hostToken: players[0]!.session.playerToken }, { role: 'host', roomCode: game.roomCode, hostToken: game.roomCode }]) {
      const peer = new Peer(game.baseUrl, auth);
      game.peers.push(peer);
      await expect(peer.connect()).rejects.toMatchObject({ data: { code: expect.stringMatching(/BAD_REQUEST|UNAUTHORIZED/) } });
      expect(peer.socket.connected).toBe(false);
      expect(peer.states).toHaveLength(0);
    }
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/host/verify'], ['GET', '/api/host/network'], ['GET', '/api/rooms'], ['POST', '/api/rooms', {}],
      ['GET', `/api/rooms/${game.roomCode}/export.json`], ['GET', `/api/rooms/${game.roomCode}/export.csv`],
      ['POST', `/api/rooms/${game.roomCode}/bots`, { count: 1 }], ['DELETE', `/api/rooms/${game.roomCode}/bots`],
      ['GET', '/api/host/bank'], ['PUT', '/api/host/bank', game.bank], ['POST', '/api/host/bank/reset'], ['POST', '/api/host/images'],
    ];
    for (const [method, route, body] of routes) for (const token of [undefined, players[0]!.session.playerToken, game.roomCode]) {
      const response = await game.response(method, route, body, token);
      expect(response.response.status, `${method} ${route}`).toBe(401);
      expect(response.payload).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    }
    expect((await game.export()).room.version).toBe(before.room.version);
    expect((await game.export()).scoreLedger).toEqual(before.scoreLedger);
    await game.command({ type: 'game.start' });
    await game.command({ type: 'round.begin' });
    await present(game);
    const value = { kind: 'price', amountCents: 900 } as const;
    expect(await player.player({ type: 'bid.submit', value })).toMatchObject({ ok: false, error: { code: 'NOT_CAPTAIN' } });
    for (const extra of [{ playerId: players[0]!.session.playerId }, { teamId: teamIds[1] }, { playerId: players[2]!.session.playerId, teamId: teamIds[1] }]) {
      expect(await player.send('player:command', { type: 'bid.submit', value, commandId: commandId(), ...extra })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(await captains[0]!.send('player:command', { type: 'suggestion.set', value, commandId: commandId(), ...extra })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    }
    success(await captains[0]!.player({ type: 'bid.submit', value }));
    await game.host.waitFor(view => view.activeQuestion?.lockedBids.length === 1);
    expect(game.host.view.activeQuestion!.lockedBids).toEqual([{ teamId: teamIds[0], value }]);
    assertWireSecrecy(game);
  } finally { await game.close(); }
}, 15000);
