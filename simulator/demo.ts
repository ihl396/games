import { setTimeout as delay } from 'node:timers/promises';
import { REST_ROUTES, roomRoute } from '../shared/src/index';
import type { CreateRoomResponse, ExportJsonResponse, HostLoginResponse, HostView, PlayerView } from '../shared/src/index';
import { PlayerFleet } from './players';
import { baseUrl, ProtocolError, ProtocolSession, requestJson, type HostInput } from './protocol';

export interface DemoOptions {
  url: string; password: string; players: number; seed: number; seconds?: number; bidGraceMs?: number; commandDelayMs?: number; decisionDelayScale?: number;
  signal?: AbortSignal; log?: (message: string) => void; onPlayerState?: (view: PlayerView) => void;
}

/** Host orchestration is separate from PlayerFleet; no host snapshot is ever supplied to a bot. */
export async function runDemo(options: DemoOptions): Promise<ExportJsonResponse> {
  const url = baseUrl(options.url);
  const signal = options.signal;
  const seconds = options.seconds ?? 5;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw new Error('Timer seconds must be between 1 and 3600.');
  if (!Number.isInteger(options.players) || options.players < 2 || options.players > 24) throw new Error('Demo requires 2–24 players for the default six teams.');
  const { hostToken } = await requestJson<HostLoginResponse>(`${url}${REST_ROUTES.hostLogin}`, {
    method: 'POST', body: { password: options.password }, ...(signal ? { signal } : {}),
  });
  const { roomCode } = await requestJson<CreateRoomResponse>(`${url}${REST_ROUTES.rooms}`, {
    method: 'POST', token: hostToken,
    body: { settings: { timersSeconds: { single: seconds, cart: seconds, higherLower: seconds, showcase: seconds, tiebreaker: seconds }, bidGraceMs: options.bidGraceMs ?? 0 } },
    ...(signal ? { signal } : {}),
  });
  options.log?.(`Created room ${roomCode}; seed ${options.seed}.`);
  const host = new ProtocolSession(url, { role: 'host', roomCode, hostToken });
  const fleet = new PlayerFleet({ decisionDelayScale: options.decisionDelayScale ?? 1, ...(options.onPlayerState ? { onState: options.onPlayerState } : {}), onStatus: message => options.log?.(message) });
  const stop = () => { host.stop(); void fleet.close(); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    signal?.throwIfAborted();
    host.start();
    await host.waitFor(() => true, 15_000, signal);
    const added = await fleet.add({ baseUrl: url, roomCode, count: options.players, seed: options.seed });
    await host.waitFor(view => added.playerIds.every(id => view.players.some(player => player.id === id && player.teamId !== null && player.connected)), 15_000, signal);
    options.log?.(`Ready: ${added.playerIds.length} players, ${host.view!.teams.length} teams.`);
    await driveGame(host, { commandDelayMs: options.commandDelayMs ?? 65, ...(signal ? { signal } : {}), ...(options.log ? { log: options.log } : {}) });
    const results = await requestJson<ExportJsonResponse>(`${url}${roomRoute(REST_ROUTES.exportJson, roomCode)}`, { token: hostToken, ...(signal ? { signal } : {}) });
    options.log?.(formatResults(results));
    return results;
  } finally {
    signal?.removeEventListener('abort', stop);
    await fleet.close();
    host.stop();
  }
}

export async function driveGame(host: ProtocolSession<'host'>, options: { signal?: AbortSignal; log?: (message: string) => void; commandDelayMs?: number } = {}): Promise<HostView> {
  const commandDelayMs = options.commandDelayMs ?? 65;
  if (!Number.isFinite(commandDelayMs) || commandDelayMs < 0) throw new Error('Command delay must be a nonnegative number of milliseconds.');
  const send = async (command: HostInput) => {
    options.signal?.throwIfAborted();
    const ack = await host.send(command);
    if (!ack.ok) throw new ProtocolError(ack.error.code, `${command.type}: ${ack.error.message}`);
    // The default pace stays under the host command bucket even without bidding waits.
    if (commandDelayMs > 0) await delay(commandDelayMs, undefined, options.signal ? { signal: options.signal } : {});
  };
  let logged = '';
  for (;;) {
    const view = await host.waitFor(() => true, 60_000, options.signal);
    if (view.phase === 'ended') return view;
    const active = view.activeQuestion;
    const key = `${view.phase}:${active?.id}:${active?.stage}:${active?.attempt}:${view.final?.step}`;
    if (key !== logged) {
      const counts: Record<string, number> = {};
      for (const result of active?.results ?? []) counts[result.outcome] = (counts[result.outcome] ?? 0) + 1;
      options.log?.(`${view.round?.name ?? view.phase}${active ? ` / ${active.id} / ${active.stage} (attempt ${active.attempt})` : ''}${Object.keys(counts).length ? ` — ${JSON.stringify(counts)}` : ''}`);
      logged = key;
    }
    const legal = (type: HostInput['type']) => view.legalCommands.includes(type);
    if (view.phase === 'lobby') { await send({ type: 'game.start' }); continue; }
    if (view.phase === 'round_intro') { await send({ type: 'round.begin' }); continue; }
    if (view.phase === 'final') {
      await send({ type: view.final?.step === 'standings' ? 'game.end' : 'final.next' }); continue;
    }
    if (active?.stage === 'bidding') {
      if (legal('timer.resume')) { await send({ type: 'timer.resume' }); continue; }
      await host.waitFor(next => next.activeQuestion?.stage !== 'bidding' || next.activeQuestion.timer.status === 'paused', active.timer.durationMs + 60_000, options.signal);
      continue;
    }
    if (legal('question.present')) { await send({ type: 'question.present' }); continue; }
    if (legal('question.presentNext')) { await send({ type: 'question.presentNext' }); continue; }
    if (legal('bidding.open')) { await send({ type: 'bidding.open' }); continue; }
    if (legal('bids.reveal')) { await send({ type: 'bids.reveal' }); continue; }
    if (legal('rebid.start')) { await send({ type: 'rebid.start' }); continue; }
    if (legal('price.reveal')) { await send({ type: 'price.reveal' }); continue; }
    if (legal('price.revealNext')) { await send({ type: 'price.revealNext' }); continue; }
    if (legal('results.show')) { await send({ type: 'results.show' }); continue; }
    if (legal('leaderboard.show')) { await send({ type: 'leaderboard.show' }); continue; }
    if (legal('game.next')) { await send({ type: 'game.next' }); continue; }
    if (legal('final.start')) {
      const unused = view.lineup.tiebreakers.some(question => !view.history.some(history => history.question.id === question.id));
      const tie = ([1, 2, 3] as const).find(place => view.leaderboard.filter(entry => entry.rank <= place && place < entry.rank + view.leaderboard.filter(other => other.rank === entry.rank).length).length > 1);
      await send(unused && tie ? { type: 'tiebreaker.start', place: tie } : { type: 'final.start' });
      continue;
    }
    throw new Error(`No automatic host action for ${view.phase}/${active?.stage ?? 'none'}.`);
  }
}

export function formatResults(results: ExportJsonResponse): string {
  const lines = results.room.leaderboard.map(entry => {
    const team = results.room.teams.find(team => team.id === entry.teamId);
    return `${entry.rank}. ${team?.name ?? entry.teamId}: ${entry.totalPoints} points`;
  });
  const outcomes: Record<string, number> = {};
  for (const history of results.room.history) {
    if (history.invalidated || history.question.type === 'tiebreaker') continue;
    for (const result of history.results ?? []) outcomes[result.outcome] = (outcomes[result.outcome] ?? 0) + 1;
  }
  return `Final standings (${results.room.roomCode})\n${lines.join('\n')}\nOutcomes: ${JSON.stringify(outcomes)}`;
}
