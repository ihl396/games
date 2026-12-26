import { describe, it } from 'vitest';
import type { ExportJsonResponse, PlayerView } from '../shared/src/index';
import { runDemo } from './demo';
import { PlayerFleet } from './players';
import { requestJson } from './protocol';
import { draw } from './strategy';
import { command, createRoom, human, PASSWORD, startIsolatedServer, startServer } from './test-support';

function decisions(results: ExportJsonResponse) {
  const name = (id: string) => results.room.teams.find(team => team.id === id)!.name;
  return results.room.history.map(history => ({
    question: history.question.id,
    attempts: history.attempts.map(attempt => ({ attempt: attempt.attempt, allOver: attempt.allOver, bids: attempt.bids.map(bid => ({ team: name(bid.teamId), value: bid.value })).sort((a, b) => a.team.localeCompare(b.team)) })),
    results: history.results?.map(result => ({ ...result, teamId: name(result.teamId) })),
  }));
}
function checkSecrecy(view: PlayerView): string[] {
  const failures: string[] = [];
  const serialized = JSON.stringify(view);
  if (/"(?:priceCents|sourceUrl|model|priceNote|lineup|auditLog|deviceId|playerToken|tokenHash)":/.test(serialized)) failures.push('private field in player snapshot');
  const active = view.activeQuestion;
  if (active && !['price_reveal', 'results'].includes(active.stage) && /"(?:revealedPrices|actualTotalCents|unitPriceCents|higherLowerAnswer)":/.test(serialized)) failures.push('price before reveal');
  if (active?.stage === 'price_reveal' && !active.revealedPrices.totalRevealed && 'actualTotalCents' in active.revealedPrices) failures.push('total before total reveal');
  return failures;
}

describe('real protocol simulated games', () => {
  it.concurrent('plays all rounds unattended, has a plausible outcome spread, preserves secrecy and reproduces a seed', async ({ expect, onTestFinished }) => {
    const cleanups: (() => Promise<void> | void)[] = [];
    onTestFinished(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });
    const servers = await Promise.all([startIsolatedServer(), startIsolatedServer()]); servers.forEach(server => cleanups.push(server.close));
    const leaks: string[] = [];
    let snapshots = 0;
    const progress = new Map<string, string>();
    const commandErrors: string[] = [];
    const games = await Promise.all(servers.map(server => runDemo({
      url: server.url, password: PASSWORD, players: 22, seed: 20261205, seconds: 1, bidGraceMs: 0, commandDelayMs: 0,
      log: message => {
        progress.set(server.url, message);
        if (/(?:bid.submit|suggestion.set):/.test(message)) commandErrors.push(message);
      },
      onPlayerState: view => { snapshots++; leaks.push(...checkSecrecy(view)); },
    }))).catch(error => { throw new Error(`Unattended games failed: ${JSON.stringify([...progress])}`, { cause: error }); });
    expect(commandErrors).toEqual([]);
    for (const game of games) for (const history of game.room.history.filter(history => history.question.type !== 'tiebreaker')) {
      for (const attempt of history.attempts) {
        const expectedBidders = game.room.teams.filter((_, index) => draw(20261205, index + 1, history.question.id, attempt.attempt, 'miss') >= 0.055);
        expect(attempt.bids.map(bid => bid.teamId).sort()).toEqual(expectedBidders.map(team => team.id).sort());
      }
    }
    const first = games[0]!;
    expect(first.room.phase).toBe('ended');
    expect(first.room.final?.step).toBe('standings');
    expect(first.room.players).toHaveLength(22);
    expect(first.room.teams.map(team => team.memberIds.length)).toEqual([4, 4, 4, 4, 3, 3]);
    const official = first.room.history.filter(history => history.question.type !== 'tiebreaker');
    expect(official).toHaveLength(17);
    expect(official.every(history => history.results?.length === 6)).toBe(true);
    expect(new Set(official.map(history => history.question.type))).toEqual(new Set(['single', 'cart', 'higher_lower', 'showcase']));
    const outcomes: Record<string, number> = {};
    for (const history of official) for (const result of history.results!) outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
    expect(outcomes.qualifying).toBeGreaterThan(5); expect(outcomes.over).toBeGreaterThan(5);
    expect(outcomes.correct).toBeGreaterThan(5); expect(outcomes.incorrect).toBeGreaterThan(5);
    expect(outcomes.missing).toBeGreaterThan(0); expect(outcomes.missing, JSON.stringify({ outcomes, commandErrors })).toBeLessThan(15);
    const close = official.flatMap(history => history.results!).filter(result => result.differenceCents !== null && result.differenceCents <= 200);
    expect(close.length).toBeGreaterThan(0);
    expect(snapshots).toBeGreaterThan(1000); expect(leaks).toEqual([]);
    expect(decisions(games[1]!)).toEqual(decisions(first));
    const scoredIds = new Set(first.scoreLedger.filter(event => !event.void && event.questionId).map(event => event.questionId));
    expect(scoredIds.size).toBe(17);
  }, 90_000);

  it.concurrent('reconnects stored player tokens after a server restart and stops when the host removes external bots', async ({ expect, onTestFinished }) => {
    const cleanups: (() => Promise<void> | void)[] = [];
    onTestFinished(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });
    const server = await startServer(); cleanups.push(server.close);
    const { host, hostToken, roomCode } = await createRoom(server.url, { timersSeconds: { single: 1, cart: 1, higherLower: 1, showcase: 1, tiebreaker: 1 }, bidGraceMs: 0 });
    cleanups.push(() => host.stop());
    const stopped: string[] = [];
    const fleet = new PlayerFleet({ decisionDelayScale: 0.25, onStatus: status => stopped.push(status) }); cleanups.push(() => fleet.close());
    const joined = await fleet.add({ baseUrl: server.url, roomCode, count: 6, seed: 42 });
    await command(host, { type: 'game.start' }); await command(host, { type: 'round.begin' });
    await command(host, { type: 'question.present' }); await command(host, { type: 'bidding.open' });
    await server.restart();
    const restored = await host.waitFor(view => view.activeQuestion?.timer.status === 'paused' && view.players.every(player => player.connected), 15_000);
    expect(restored.players.map(player => player.id).sort()).toEqual([...joined.playerIds].sort());
    await command(host, { type: 'timer.resume' });
    const closed = await host.waitFor(view => view.activeQuestion?.stage === 'closed', 10_000);
    expect(closed.activeQuestion!.lockedBids.length).toBeGreaterThanOrEqual(4);
    await requestJson(`${server.url}/api/rooms/${roomCode}/bots`, { method: 'DELETE', token: hostToken });
    await host.waitFor(view => view.players.length === 0);
    await expect.poll(() => stopped.filter(status => status.includes('Invalid player credential')), { timeout: 800 }).toHaveLength(6);
    expect((await fleet.remove(roomCode)).playerIds.sort()).toEqual([...joined.playerIds].sort());
    expect(host.view!.players).toHaveLength(0);
  }, 30_000);

  it.concurrent('suggests on a human-captained team but never bids for its captain, including while disconnected', async ({ expect, onTestFinished }) => {
    const cleanups: (() => Promise<void> | void)[] = [];
    onTestFinished(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });
    const server = await startServer(); cleanups.push(server.close);
    const { host, roomCode } = await createRoom(server.url, { maxTeams: 2, timersSeconds: { single: 1, cart: 1, higherLower: 1, showcase: 1, tiebreaker: 1 }, bidGraceMs: 0 }); cleanups.push(() => host.stop());
    const guest = await human(server.url, roomCode); cleanups.push(() => guest.session.stop());
    expect((await guest.session.send({ type: 'team.create', name: 'Human captains' })).ok).toBe(true);
    const teamId = guest.session.view!.ownTeam!.teamId;
    let suggestions = 0;
    const fleet = new PlayerFleet({ decisionDelayScale: 0.25, onState: view => { if (view.ownTeam?.teamId === teamId) suggestions = Math.max(suggestions, view.ownTeam.suggestions.length); } }); cleanups.push(() => fleet.close());
    await fleet.add({ baseUrl: server.url, roomCode, count: 7, seed: 101 });
    guest.session.stop();
    await command(host, { type: 'game.start' }); await command(host, { type: 'round.begin' });
    await command(host, { type: 'question.present' }); await command(host, { type: 'bidding.open' });
    const closed = await host.waitFor(view => view.activeQuestion?.stage === 'closed', 10_000);
    expect(suggestions).toBe(3);
    expect(closed.activeQuestion!.lockedBids.some(bid => bid.teamId === teamId)).toBe(false);
    expect(closed.teams.find(team => team.id === teamId)?.captainId).toBe(guest.playerId);
  }, 20_000);

  it.concurrent('participates in an all-over rebid and an eligible sudden-death tiebreak using player commands', async ({ expect, onTestFinished }) => {
    const cleanups: (() => Promise<void> | void)[] = [];
    onTestFinished(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });
    const server = await startServer(); cleanups.push(server.close);
    const { host, roomCode } = await createRoom(server.url, { timersSeconds: { single: 1, cart: 1, higherLower: 1, showcase: 1, tiebreaker: 1 }, bidGraceMs: 0 }); cleanups.push(() => host.stop());
    const fleet = new PlayerFleet({ decisionDelayScale: 0.25 }); cleanups.push(() => fleet.close());
    await fleet.add({ baseUrl: server.url, roomCode, count: 6, seed: 42 });
    const question = host.view!.lineup.rounds[0].questions[0]!;
    if (!('product' in question)) throw new Error('Expected fixture single');
    // Only the independent test host knows this price. Players receive the ordinary public projection.
    await command(host, { type: 'lineup.editProduct', productId: question.product.id, patch: { priceCents: 1 } });
    await command(host, { type: 'game.start' }); await command(host, { type: 'round.begin' });
    await command(host, { type: 'question.present' }); await command(host, { type: 'bidding.open' });
    const first = await host.waitFor(view => view.activeQuestion?.stage === 'closed', 10_000);
    expect(first.activeQuestion!.allOver).toBe(true);
    await command(host, { type: 'bids.reveal' }); await command(host, { type: 'rebid.start' });
    const second = await host.waitFor(view => view.activeQuestion?.stage === 'closed' && view.activeQuestion.attempt === 2, 10_000);
    expect(second.activeQuestion!.lockedBids.length).toBeGreaterThan(0);
    for (const bid of second.activeQuestion!.lockedBids) {
      const previous = first.activeQuestion!.lockedBids.find(previous => previous.teamId === bid.teamId);
      if (previous?.value.kind === 'price' && bid.value.kind === 'price') expect(bid.value.amountCents).toBeLessThan(previous.value.amountCents);
    }
    await command(host, { type: 'bids.reveal' }); await command(host, { type: 'price.reveal' }); await command(host, { type: 'results.show' });
    const scores = host.view!.teams.map(team => team.totalPoints);
    await command(host, { type: 'tiebreaker.start', place: 1 });
    await command(host, { type: 'question.present' }); await command(host, { type: 'bidding.open' });
    const tie = await host.waitFor(view => view.activeQuestion?.stage === 'closed', 10_000);
    expect(tie.activeQuestion!.type).toBe('tiebreaker');
    expect(tie.activeQuestion!.lockedBids).toHaveLength(6);
    await command(host, { type: 'bids.reveal' }); await command(host, { type: 'price.reveal' }); await command(host, { type: 'results.show' });
    expect(host.view!.tiebreakResults).toHaveLength(1);
    expect(host.view!.teams.map(team => team.totalPoints)).toEqual(scores);
  }, 30_000);
});
