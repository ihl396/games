import { expect, it } from 'vitest';
import type { DisplayView, HostView, PlayerView } from '../../../shared/src/index';
import { GameHarness, commandId, pause, present, reveal, success, teams } from './harness';
import { assertWireSecrecy } from './secrecy';

it('broadcasts the host’s TV sound preferences and restores them after restart', async () => {
  const game = new GameHarness();
  try {
    await game.start({ audio: { muted: false, volume: 0.4 } });
    const display = await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    expect(display.view.settings.audio).toStrictEqual({ muted: false, volume: 0.4 });
    const audio = {
      muted: false, volume: 0.4, music: false, announcer: true, effects: false,
      musicVolume: 0.25, announcerVolume: 1, effectsVolume: 0,
    };
    await game.command({ type: 'settings.update', patch: { audio } });
    expect(game.host.view.settings.audio).toEqual(audio);
    expect(display.view.settings.audio).toEqual(audio);
    await game.stop();
    await game.boot();
    const restored = await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    expect(restored.view.settings.audio).toEqual(audio);
  } finally { await game.close(); }
});

it('broadcasts pause/resume/extension deadlines, refuses paused and late bids and expires once at deadline plus grace', async () => {
  const game = new GameHarness();
  try {
    await game.start({ timersSeconds: { single: 1, cart: 1, higherLower: 1, showcase: 1, tiebreaker: 1 }, bidGraceMs: 80 });
    const { captains } = await teams(game);
    await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    await game.command({ type: 'game.start' });
    await game.command({ type: 'round.begin' });
    await present(game);
    const first = game.host.view.activeQuestion!.timer;
    if (first.status !== 'running') throw new Error('Expected running timer');
    const checkTimers = () => {
      for (const peer of game.peers) {
        const active = peer.view.activeQuestion;
        expect(active && 'timer' in active ? active.timer : null).toEqual(game.host.view.activeQuestion!.timer);
      }
    };
    checkTimers();
    await game.command({ type: 'timer.pause' });
    const paused = game.host.view.activeQuestion!.timer;
    if (paused.status !== 'paused') throw new Error('Expected paused timer');
    expect(paused.remainingMs).toBeGreaterThan(0);
    checkTimers();
    expect(await captains[0]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 900 } })).toMatchObject({ ok: false, error: { code: 'PAUSED' } });
    await pause(40);
    await game.command({ type: 'timer.extend', seconds: 1 });
    expect(game.host.view.activeQuestion!.timer).toMatchObject({ remainingMs: paused.remainingMs + 1000 });
    checkTimers();
    await game.command({ type: 'timer.resume' });
    const resumed = game.host.view.activeQuestion!.timer;
    if (resumed.status !== 'running') throw new Error('Expected resumed timer');
    expect(resumed.deadlineAt).toBeGreaterThan(first.deadlineAt + 1000);
    checkTimers();
    await game.command({ type: 'timer.extend', seconds: 1 });
    const extended = game.host.view.activeQuestion!.timer;
    if (extended.status !== 'running') throw new Error('Expected extended timer');
    expect(extended.deadlineAt).toBe(resumed.deadlineAt + 1000);
    checkTimers();
    const syncedAt = await new Promise<number>(resolve => captains[0]!.socket.emit('time:sync', resolve));
    expect(Math.abs(syncedAt - Date.now())).toBeLessThan(1000);
    captains[0]!.wire.push({ event: 'time:sync:ack', payload: syncedAt, version: captains[0]!.view.version });
    await pause(Math.max(0, first.deadlineAt + 100 - Date.now()));
    expect(game.host.view.activeQuestion!.stage).toBe('bidding');
    success(await captains[0]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 900 } }));
    await game.host.waitFor(view => view.activeQuestion?.stage === 'closed', 3500);
    expect(game.host.view.serverNow).toBeGreaterThanOrEqual(extended.deadlineAt + 80);
    await game.sync();
    const closedVersion = game.host.view.version;
    expect(await captains[1]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 800 } })).toMatchObject({ ok: false, error: { code: 'BIDDING_CLOSED' } });
    await pause(120);
    expect(game.host.view.version).toBe(closedVersion);
    for (const peer of game.peers) {
      const closes = peer.wire.filter(message => message.event === 'notice' && (message.payload as { event: { type: string } }).event.type === 'bidding.closed');
      expect(closes).toHaveLength(1);
    }
    await game.command({ type: 'bidding.reopen', seconds: 1 });
    expect(game.host.view.activeQuestion!.lockedBids).toHaveLength(1);
    success(await captains[1]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 800 } }));
    await reveal(game);
    assertWireSecrecy(game);
  } finally { await game.close(); }
}, 12000);

it('recovers a whole player in one message, reassigns captaincy mid-question, voids scored events and audits adjustments', async () => {
  const game = new GameHarness();
  try {
    await game.start();
    const { players, captains, teamIds } = await teams(game, [3, 1]);
    await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    await game.command({ type: 'game.start' });
    await game.command({ type: 'round.begin' });
    await present(game);
    success(await players[1]!.peer.player({ type: 'suggestion.set', value: { kind: 'price', amountCents: 777 } }));
    expect(await players[1]!.peer.player({ type: 'captain.claim' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    captains[0]!.close();
    await game.host.waitFor(view => view.players.find(player => player.id === players[0]!.session.playerId)?.connected === false);
    await players[1]!.peer.waitFor(view => view.ownTeam?.canClaimCaptain === true);
    success(await players[1]!.peer.player({ type: 'captain.claim' }));
    success(await players[1]!.peer.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } }));
    const reconnected = await game.player(players[0]!.session);
    expect(reconnected.states).toHaveLength(1);
    expect(reconnected.view).toMatchObject({
      role: 'player', playerId: players[0]!.session.playerId, phase: 'question',
      activeQuestion: { stage: 'bidding', lockedTeamIds: [teamIds[0]] },
      ownTeam: { teamId: teamIds[0], lockedBid: { kind: 'price', amountCents: 1000 }, suggestions: [{ playerId: players[1]!.session.playerId, value: { kind: 'price', amountCents: 777 } }] },
    });
    expect(reconnected.view.players).toHaveLength(4);
    expect(reconnected.view.teams[0]!.captainId).toBe(players[1]!.session.playerId);
    expect(await reconnected.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } })).toMatchObject({ ok: false, error: { code: 'NOT_CAPTAIN' } });
    await game.command({ type: 'captain.set', teamId: teamIds[0]!, playerId: players[2]!.session.playerId });
    await game.command({ type: 'bid.unlock', teamId: teamIds[0]! });
    success(await players[2]!.peer.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } }));
    success(await captains[1]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 1100 } }));
    const resultsId = await reveal(game);
    const scored = await game.export();
    expect(scored.room.teams.map(team => team.totalPoints)).toEqual([200, 0]);
    await game.command({ type: 'question.invalidate', replaceWithBackup: true });
    const invalidated = await game.export();
    expect(invalidated.room.teams.map(team => team.totalPoints)).toEqual([0, 0]);
    expect(invalidated.scoreLedger.map(event => event.id)).toEqual(scored.scoreLedger.map(event => event.id));
    expect(invalidated.scoreLedger.every(event => event.void)).toBe(true);
    expect(invalidated.room.history[0]!.invalidated).toBe(true);
    expect(invalidated.room.auditLog).toEqual(expect.arrayContaining([expect.objectContaining({ action: 'question.invalidate', actor: 'host' })]));
    success(await game.host.host({ type: 'results.show' }, resultsId));
    expect((await game.export()).scoreLedger).toEqual(invalidated.scoreLedger);
    const adjustment = { type: 'score.adjust', teamId: teamIds[0]!, deltaPoints: 17, reason: 'Verified host correction' } as const;
    const id = commandId();
    await game.command(adjustment, id);
    const adjusted = await game.export();
    success(await game.host.host(adjustment, id));
    expect((await game.export()).scoreLedger).toEqual(adjusted.scoreLedger);
    expect(await game.host.host({ ...adjustment, deltaPoints: 99 }, id)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(adjusted.room.teams.map(team => team.totalPoints)).toEqual([17, 0]);
    expect(adjusted.scoreLedger.at(-1)).toMatchObject({ teamId: teamIds[0], points: 17, reason: adjustment.reason, questionId: null, void: false });
    expect(adjusted.room.auditLog).toEqual(expect.arrayContaining([expect.objectContaining({ actor: 'host', action: 'score.adjust', detail: adjustment.reason })]));
    await game.command({ type: 'game.next' });
    expect(game.host.view.activeQuestion!.question.id).toBe(game.bank.lineup.backups[0]);
    assertWireSecrecy(game);
  } finally { await game.close(); }
}, 15000);

it('restarts mid-bidding with the same credentials and a paused countdown, preserves receipts, then completes the game', async () => {
  const game = new GameHarness();
  try {
    await game.start();
    const { players, teamIds } = await teams(game);
    await game.command({ type: 'game.start' });
    await game.command({ type: 'round.begin' });
    await present(game);
    const bidId = commandId();
    success(await players[0]!.peer.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } }, bidId));
    const before = await game.export();
    const roomCode = game.roomCode;
    const hostToken = game.hostToken;
    await game.stop();
    await game.boot();
    expect(await game.json('GET', '/api/host/verify', undefined, hostToken)).toEqual({ ok: true });
    game.host = await game.connect<HostView>({ role: 'host', roomCode, hostToken });
    const captains = await Promise.all(players.map(player => game.player(player.session)));
    const display = await game.connect<DisplayView>({ role: 'display', roomCode });
    expect(game.host.view.version).toBe(before.room.version + 1);
    expect(game.host.view.activeQuestion).toMatchObject({ stage: 'bidding', timer: { status: 'paused' }, lockedBids: [{ teamId: teamIds[0], value: { kind: 'price', amountCents: 1000 } }] });
    const restored = game.host.view.activeQuestion!.timer;
    if (restored.status !== 'paused') throw new Error('Restored countdown must be paused');
    expect(restored.remainingMs).toBeGreaterThan(0);
    expect(restored.remainingMs).toBeLessThanOrEqual(restored.durationMs);
    await pause(100);
    for (const peer of [game.host, display, ...captains]) {
      const active = peer.view.activeQuestion;
      expect(active && 'timer' in active ? active.timer : null).toEqual(restored);
    }
    const version = game.host.view.version;
    success(await captains[0]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 1000 } }, bidId));
    expect(captains[0]!.view.version).toBe(version);
    expect(await captains[1]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 900 } })).toMatchObject({ ok: false, error: { code: 'PAUSED' } });
    await game.command({ type: 'timer.resume' });
    success(await captains[1]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: 900 } }));
    await reveal(game);
    const questionCount = before.room.lineup.rounds.reduce((sum, round) => sum + round.questions.length, 0);
    for (let index = 1; index < questionCount; index++) {
      await game.command({ type: 'game.next' });
      if (game.host.view.phase === 'round_intro') await game.command({ type: 'round.begin' });
      await present(game);
      const active = game.host.view.activeQuestion!;
      for (const captain of captains) success(await captain.player({ type: 'bid.submit', value: active.type === 'higher_lower'
        ? { kind: 'choice', choice: active.higherLowerAnswer! } : { kind: 'price', amountCents: active.actualTotalCents } }));
      await reveal(game);
    }
    await game.command({ type: 'final.start' });
    while (game.host.view.final!.step !== 'standings') await game.command({ type: 'final.next' });
    await game.command({ type: 'game.end' });
    const finished = await game.export();
    expect(finished.room.phase).toBe('ended');
    expect(finished.room.history).toHaveLength(questionCount);
    for (const team of finished.room.teams) expect(team.totalPoints).toBe(finished.scoreLedger.filter(event => !event.void && event.teamId === team.id).reduce((sum, event) => sum + event.points, 0));
    for (const captain of captains) expect((captain.view as PlayerView).phase).toBe('ended');
    assertWireSecrecy(game);
  } finally { await game.close(); }
}, 30000);
