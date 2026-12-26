import { expect, it } from 'vitest';
import { ROUNDS, type DisplayView, type ExportJsonResponse } from '../../../shared/src/index';
import { GameHarness, commandId, present, reveal, success, teams } from './harness';
import { assertWireSecrecy } from './secrecy';

function ledgerTotals(exported: ExportJsonResponse) {
  for (const team of exported.room.teams) {
    expect(team.totalPoints).toBe(exported.scoreLedger.filter(event => event.teamId === team.id && !event.void).reduce((total, event) => total + event.points, 0));
    expect(exported.room.leaderboard.find(entry => entry.teamId === team.id)?.totalPoints).toBe(team.totalPoints);
  }
}

it('plays every question, rebids, prize-place tiebreakers and finale over HTTP/sockets while scanning every public payload', async () => {
  const game = new GameHarness();
  try {
    await game.start();
    const display = await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
    const { players, captains, teamIds } = await teams(game, [4, 4, 4, 4, 3, 3]);
    expect(display.view.players).toHaveLength(22);
    expect(display.view.teams.map(team => team.memberIds.length)).toEqual([4, 4, 4, 4, 3, 3]);
    expect(display.view.joinUrl).toBe(`http://party.example:3000/play/${game.roomCode}`);
    const higherQuestion = game.host.view.lineup.rounds[2].questions[0]!;
    await game.command({ type: 'lineup.editQuestion', questionId: higherQuestion.id, patch: { proposedPriceCents: higherQuestion.product.priceCents - 100 } });
    const id = commandId();
    await game.command({ type: 'game.start' }, id);
    const startVersion = game.host.view.version;
    success(await game.host.host({ type: 'game.start' }, id));
    expect(game.host.view.version).toBe(startVersion);
    expect(game.host.view.phase).toBe('round_intro');
    const roundIds = new Set<string>();
    let questionIndex = 0;
    const questionCount = ROUNDS.reduce((sum, round) => sum + round.count, 0);
    for (const { count } of ROUNDS) {
      expect(game.host.view.phase).toBe('round_intro');
      roundIds.add(game.host.view.round!.id);
      await game.command({ type: 'round.begin' });
      for (let offset = 0; offset < count; offset++, questionIndex++) {
        await present(game);
        const active = game.host.view.activeQuestion!;
        const actual = active.actualTotalCents;
        if ('items' in active.question) expect(actual).toBe(active.question.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0));
        else expect(actual).toBe(active.question.product.priceCents);
        if (active.question.type === 'higher_lower') expect(active.higherLowerAnswer).toBe(actual > active.question.proposedPriceCents ? 'higher' : 'lower');
        const values = active.type === 'higher_lower'
          ? captains.map((_, index) => ({ kind: 'choice' as const, choice: index % 2 === 0 ? active.higherLowerAnswer! : active.higherLowerAnswer === 'higher' ? 'lower' as const : 'higher' as const }))
          : [actual, actual - 100, actual - 100, actual - 200, actual + 100, null].map(amount => amount === null ? null : ({ kind: 'price' as const, amountCents: amount }));
        if (questionIndex === 0) {
          const suggestion = { kind: 'price' as const, amountCents: 7654321 };
          success(await players[1]!.peer.player({ type: 'suggestion.set', value: suggestion }));
          await game.host.waitFor(view => view.version >= players[1]!.peer.view.version);
          await game.sync();
          for (const player of players) expect(player.peer.view.ownTeam!.suggestions).toHaveLength(player.teamId === teamIds[0] ? 1 : 0);
          expect(JSON.stringify(game.host.view)).not.toContain('7654321');
          expect(JSON.stringify(display.view)).not.toContain('7654321');
        }
        if (questionIndex === 1 || questionIndex === 2) {
          for (const captain of captains) success(await captain.player({ type: 'bid.submit', value: { kind: 'price', amountCents: actual + 100 } }));
          await game.command({ type: 'bidding.close' });
          expect(game.host.view.activeQuestion!.allOver).toBe(true);
          await game.command({ type: 'bids.reveal' });
          await game.command({ type: 'rebid.start' });
          expect(game.host.view.activeQuestion).toMatchObject({ attempt: 2, lockedBids: [] });
          for (const player of players) expect(player.peer.view.ownTeam).toMatchObject({ lockedBid: null, suggestions: [] });
        }
        for (const [index, captain] of captains.entries()) {
          const value = questionIndex === 2 ? { kind: 'price' as const, amountCents: actual + 200 } : values[index];
          if (!value) continue;
          const bidId = commandId();
          success(await captain.player({ type: 'bid.submit', value }, bidId));
          if (questionIndex === 0 && index === 0) {
            const version = captain.view.version;
            success(await captain.player({ type: 'bid.submit', value }, bidId));
            expect(captain.view.version).toBe(version);
            success(await captain.player({ type: 'bid.submit', value }));
            expect(captain.view.version).toBe(version);
            expect(await captain.player({ type: 'bid.submit', value: { kind: 'price', amountCents: actual + 1 } })).toMatchObject({ ok: false, error: { code: 'ALREADY_LOCKED' } });
          }
        }
        const resultsId = await reveal(game);
        const points = game.host.view.activeQuestion!.results!.map(result => result.points);
        expect(points).toEqual(questionIndex === 2 ? [0, 0, 0, 0, 0, 0]
          : active.type === 'higher_lower' ? [50, 0, 50, 0, 50, 0]
          : active.type === 'showcase' ? [600, 180, 180, 0, 0, 0] : [200, 60, 60, 0, 0, 0]);
        if (questionIndex === 0) expect(game.host.view.activeQuestion!.results!.map(result => result.outcome)).toEqual(['exact', 'qualifying', 'qualifying', 'qualifying', 'over', 'missing']);
        const before = await game.export();
        ledgerTotals(before);
        // Retry the exact successful results.show ID, then try a fresh ID: neither can award again.
        const version = game.host.view.version;
        success(await game.host.host({ type: 'results.show' }, resultsId));
        expect(game.host.view.version).toBe(version);
        const replayId = commandId();
        expect(await game.host.host({ type: 'results.show' }, replayId)).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
        expect((await game.export()).scoreLedger).toEqual(before.scoreLedger);
        await game.command({ type: 'leaderboard.show' });
        expect(game.host.view.phase).toBe('leaderboard');
        await game.json('GET', `/api/rooms/${game.roomCode}/public`);
        for (const route of ['/api/health', '/media/novelty.svg', `/display/${game.roomCode}`, `/play/${game.roomCode}`, '/assets/client.js', '/api/host/bank', `/api/rooms/${game.roomCode}/export.json`, '/content/bank.json', '/bank.json', '/data/game.sqlite']) {
          await game.response('GET', route);
        }
        if (questionIndex + 1 < questionCount) await game.command({ type: 'game.next' });
      }
    }
    expect([...roundIds]).toEqual(['round1', 'round2', 'round3', 'round4']);
    expect(game.host.view.history).toHaveLength(questionCount);
    expect(game.host.view.history[1]!.attempts.map(attempt => attempt.allOver)).toEqual([true, false]);
    expect(game.host.view.history[2]!.attempts.map(attempt => attempt.allOver)).toEqual([true, true]);
    expect(await game.host.host({ type: 'game.next' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });

    // Score changes clear earlier tiebreaks; independently exercise each prize place.
    for (const place of [1, 2, 3] as const) {
      const target = [900, 800, 700, 600, 500, 400];
      target[place] = target[place - 1]!;
      for (const [index, teamId] of teamIds.entries()) {
        const current = game.host.view.teams.find(team => team.id === teamId)!.totalPoints;
        await game.command({ type: 'score.adjust', teamId, deltaPoints: target[index]! - current, reason: `Prize ${place} tie setup` });
      }
      await game.command({ type: 'tiebreaker.start', place });
      const eligible = teamIds.slice(place - 1, place + 1);
      expect(game.host.view.activeQuestion!.eligibleTeamIds).toEqual(eligible);
      await present(game);
      const actual = game.host.view.activeQuestion!.actualTotalCents;
      const outside = captains.find((_, index) => !eligible.includes(teamIds[index]!))!;
      expect(await outside.player({ type: 'bid.submit', value: { kind: 'price', amountCents: actual } })).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } });
      for (const [index, teamId] of eligible.entries()) success(await captains[teamIds.indexOf(teamId)]!.player({ type: 'bid.submit', value: { kind: 'price', amountCents: actual + (index === 0 ? 1 : -2) } }));
      const before = await game.export();
      await reveal(game);
      const after = await game.export();
      expect(after.scoreLedger).toEqual(before.scoreLedger);
      expect(after.room.tiebreakResults.at(-1)).toMatchObject({ place, teamIds: eligible });
      expect(after.room.leaderboard.find(entry => entry.teamId === eligible[0])!.rank).toBe(place);
      expect(after.room.leaderboard.find(entry => entry.teamId === eligible[1])!.rank).toBe(place + 1);
      ledgerTotals(after);
    }
    await game.command({ type: 'final.start' });
    expect(display.view.final?.step).toBe('intro');
    for (const step of ['third', 'second', 'first', 'awards', 'standings']) {
      await game.command({ type: 'final.next' });
      expect(display.view.final?.step).toBe(step);
    }
    expect(display.view.final!.stats.questionsPlayed).toBe(questionCount);
    expect(display.view.final!.stats.higherLower).toMatchObject({ correct: 18, submitted: 36, possible: 36, accuracy: 0.5 });
    await game.command({ type: 'game.end' });
    const exported = await game.export();
    expect(exported.room.phase).toBe('ended');
    ledgerTotals(exported);
    const csv = await game.response('GET', `/api/rooms/${game.roomCode}/export.csv`, undefined, game.hostToken);
    expect(csv.response.headers.get('content-type')).toContain('text/csv');
    expect(csv.text).toContain('"Final standings"');
    for (const entry of exported.room.leaderboard) {
      const team = exported.room.teams.find(team => team.id === entry.teamId)!;
      expect(csv.text).toContain(`"${entry.rank}","${team.name}","${entry.totalPoints}"`);
    }
    for (const history of exported.room.history) expect(csv.text).toContain(`"${history.question.id}"`);
    expect(csv.text).toContain('"Manual adjustments"');
    assertWireSecrecy(game);
  } finally { await game.close(); }
}, 45000);
