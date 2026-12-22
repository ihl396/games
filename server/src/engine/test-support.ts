import { expect } from 'vitest';
import { defaultGameSettings, hostCommandSchema } from '../../../shared/src/index';
import type { HostCommand, PlayerCommand } from '../../../shared/src/index';
import type { CreateRoomInput, Engine, EngineContext, SystemEvent, TransitionResult } from '../contracts/engine';
import { assertRoomStateInvariants } from '../domain/invariants';
import type { RoomState } from '../domain/room-state';
import { createTestContext } from '../testing/context';
import { createFixtureLineup } from '../testing/fixtures';
import { questions } from './common';
import { createEngine } from './index';
import { referenceScoring } from './reference-scoring';

export function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
export type HostInput = HostCommand extends infer C ? C extends HostCommand ? Omit<C, 'commandId'> & { commandId?: string } : never : never;
export type PlayerInput = PlayerCommand extends infer C ? C extends PlayerCommand ? Omit<C, 'commandId'> & { commandId?: string } : never : never;
export const hash = (number: number): string => number.toString(16).padStart(64, '0');

/** Every transition in this directory, including exploratory legality probes,
 * passes through this checker. Error paths must preserve the input too. */
export function checked<T>(input: RoomState, run: () => TransitionResult<T>): TransitionResult<T> {
  const before = JSON.stringify(input);
  freeze(input);
  const result = run();
  expect(JSON.stringify(input)).toBe(before);
  if (result.ok) {
    assertRoomStateInvariants(result.state);
    expect(result.state.version).toBe(input.version + Number(result.changed));
    if (!result.changed) { expect(result.state).toEqual(input); expect(result.notices).toEqual([]); }
    for (const notice of result.notices) {
      expect(notice.at).toBe(result.state.updatedAt);
      if (notice.event.type === 'suggestion.received') expect(notice.audience).toEqual({ kind: 'team', teamId: result.state.players[notice.event.playerId]!.teamId });
      else if (notice.event.type === 'display.reload') expect(notice.audience).toEqual({ kind: 'display' });
      else expect(notice.audience).toEqual({ kind: 'room' });
    }
  }
  return result;
}
export function success<T>(result: TransitionResult<T>): Extract<TransitionResult<T>, { ok: true }> {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result;
}
export function checkedCreate(engine: Engine, input: CreateRoomInput, context: EngineContext): TransitionResult {
  const before = JSON.stringify(input);
  const result = engine.createRoom(freeze(input), context);
  expect(JSON.stringify(input)).toBe(before);
  if (result.ok) {
    assertRoomStateInvariants(result.state);
    expect(result.changed).toBe(true);
    expect(result.state.updatedAt).toBe(context.now);
    expect(result.state.lastSavedAt).toBe(context.now);
  }
  return result;
}

export function sampleCommand(state: RoomState, type: HostCommand['type']): HostCommand {
  const team = Object.values(state.teams).find(team => team.deletedAt === null);
  const player = Object.values(state.players).find(player => player.removedAt === null);
  const question = state.lineup.rounds[0].questions[0];
  const payloads: Partial<Record<HostCommand['type'], object>> = {
    'settings.update': { patch: { audio: { muted: true, volume: 0.5 } } }, 'registration.set': { open: true },
    'team.create': { name: 'Probe team' }, 'team.rename': { teamId: team?.id ?? 'missing', name: 'Probe renamed' }, 'team.delete': { teamId: team?.id ?? 'missing' },
    'player.move': { playerId: player?.id ?? 'missing', teamId: null }, 'player.remove': { playerId: player?.id ?? 'missing' }, 'player.rename': { playerId: player?.id ?? 'missing', name: 'Probe guest' },
    'captain.set': { teamId: team?.id ?? 'missing', playerId: team?.captainId ?? 'missing' }, 'player.issueRejoin': { playerId: player?.id ?? 'missing' },
    'lineup.move': { questionId: question?.id ?? 'missing', toIndex: 0 }, 'lineup.swap': { questionId: question?.id ?? 'missing', backupQuestionId: state.lineup.backups[0]?.id ?? 'missing' },
    'lineup.reorder': { questionIds: questions(state).map(question => question.id) },
    'lineup.editProduct': { productId: question?.product.id ?? 'missing', patch: { name: 'Edited product' } }, 'lineup.editQuestion': { questionId: state.lineup.rounds[2].questions[0]?.id ?? 'missing', patch: { proposedPriceCents: 123 } },
    'bid.unlock': { teamId: team?.id ?? 'missing' }, 'question.invalidate': { replaceWithBackup: true },
    'score.adjust': { teamId: team?.id ?? 'missing', deltaPoints: 1, reason: 'Probe adjustment' }, 'tiebreaker.start': { place: 3 }, 'game.reset': { keepRoster: true },
  };
  return hostCommandSchema.parse({ type, commandId: `probe-${state.version}-${type}`, ...payloads[type] });
}
export function checkLegality(engine: Engine, state: RoomState): void {
  const types = engine.getLegalHostCommandTypes(freeze(state));
  expect(new Set(types).size).toBe(types.length);
  for (const option of hostCommandSchema.options) {
    const type = option.shape.type.value;
    // A separate deterministic id namespace keeps discarded probes independent.
    let id = 0;
    const context: EngineContext = { now: state.updatedAt + 1, nextId: kind => `probe-${kind}-${state.version}-${type.replaceAll('.', '-')}-${++id}`, presence: { isPlayerConnected: () => false }, reloadedLineup: createFixtureLineup(), rejoinCredential: { tokenHash: hash(9000), expiresAt: state.updatedAt + 10000 } };
    const result = checked(state, () => engine.applyHostCommand(state, sampleCommand(state, type), { sessionId: 'probe-host' }, context));
    expect(result.ok || result.error.code !== 'INVALID_STATE', `${state.phase}/${state.activeQuestion?.stage}/${state.finalStep}: ${type}`).toBe(types.includes(type));
  }
}
export function harness(initial?: RoomState, engine = createEngine({ scoring: referenceScoring() }), probe = true) {
  const clock = createTestContext(initial?.updatedAt);
  const created = initial ? null : success(checkedCreate(engine, { roomCode: ' abc234 ', settings: defaultGameSettings(), lineup: createFixtureLineup() }, clock.context()));
  let state = initial ?? created!.state;
  let commandNumber = 0;
  const context = (): EngineContext => {
    const value = clock.context();
    return { ...value, nextId: kind => `test-${value.nextId(kind)}` };
  };
  assertRoomStateInvariants(state);
  if (probe) checkLegality(engine, state);
  function accept<T>(result: TransitionResult<T>) {
    if (result.ok) {
      if (result.changed) {
        expect(result.state.updatedAt).toBe(clock.context().now);
        expect(result.state.lastSavedAt).toBe(clock.context().now);
      }
      state = result.state;
      if (probe) checkLegality(engine, state);
    }
    return result;
  }
  return {
    engine, clock, get state() { return state; },
    host(command: HostInput, extras: Partial<EngineContext> = {}) {
      const full = { commandId: `host-command-${++commandNumber}`, ...command } as HostCommand;
      clock.advance(1);
      const supplied = { ...context(), ...extras };
      return accept(checked(state, () => engine.applyHostCommand(state, freeze(full), { sessionId: 'test-host' }, supplied)));
    },
    player(playerId: string, command: PlayerInput) {
      const full = { commandId: `player-command-${++commandNumber}`, ...command } as PlayerCommand;
      clock.advance(1);
      return accept(checked(state, () => engine.applyPlayerCommand(state, playerId, freeze(full), context())));
    },
    register(number: number, name = `Guest ${number}`, overrides: Partial<Parameters<Engine['registerPlayer']>[1]> = {}) {
      clock.advance(1);
      return accept(checked(state, () => engine.registerPlayer(state, freeze({ name, deviceId: `device-${number}`, tokenHash: hash(number), isBot: false, ...overrides }), context())));
    },
    system(event: SystemEvent) { return accept(checked(state, () => engine.applySystemEvent(state, freeze(event), context()))); },
  };
}
export type Harness = ReturnType<typeof harness>;
export function advanceToBidding(h: Harness): void {
  if (h.state.phase === 'lobby') success(h.host({ type: 'game.start' }));
  if (h.state.phase === 'round_intro') success(h.host({ type: 'round.begin' }));
  success(h.host({ type: 'question.present' }));
  while (h.engine.getLegalHostCommandTypes(h.state).includes('question.presentNext')) success(h.host({ type: 'question.presentNext' }));
  success(h.host({ type: 'bidding.open' }));
}
export function revealAndScore(h: Harness): void {
  if (h.state.activeQuestion?.stage === 'bidding') success(h.host({ type: 'bidding.close' }));
  success(h.host({ type: 'bids.reveal' }));
  success(h.host({ type: 'price.reveal' }));
  while (h.engine.getLegalHostCommandTypes(h.state).includes('price.revealNext')) success(h.host({ type: 'price.revealNext' }));
  success(h.host({ type: 'results.show' }));
}
