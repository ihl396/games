import type { AppError, GameSettings, HostCommand, Notice, PlayerCommand, ResolvedLineup } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';
import type { Scoring } from './scoring';

export interface PresenceLookup { isPlayerConnected(playerId: string): boolean }
export interface EngineContext {
  /** Epoch milliseconds, fixed throughout one transition. */
  now: number;
  nextId(kind: 'room' | 'player' | 'team' | 'score' | 'result' | 'notice' | 'audit' | 'tiebreak'): string;
  presence: PresenceLookup;
  /** Required for lineup.reload; resolved by the runtime before invoking the pure engine. */
  reloadedLineup?: ResolvedLineup;
  /** Required for player.issueRejoin; runtime generates the raw credential and only passes its hash here. */
  rejoinCredential?: { tokenHash: string; expiresAt: number };
}
export interface CreateRoomInput { roomCode: string; settings: GameSettings; lineup: ResolvedLineup }
export interface RegisterPlayerInput {
  name: string; deviceId: string; tokenHash: string;
  /** Runtime derives this exclusively from deviceId.startsWith(BOT_DEVICE_ID_PREFIX). Cosmetic/removal marker only; grants no permissions. */
  isBot: boolean;
}
export type SystemEvent =
  | { type: 'countdown.expired'; questionId: string; attempt: 1 | 2; deadlineAt: number }
  | { type: 'room.restored' }
  /** Validates and consumes the one-time rejoin hash, rotates the player credential atomically. */
  | { type: 'player.rejoined'; playerId: string; rejoinTokenHash: string; newTokenHash: string };
export type TransitionResult<T = undefined> =
  | { ok: true; state: RoomState; notices: Notice[]; changed: boolean; data?: T }
  | { ok: false; error: AppError };
/** Every operation is pure and leaves the input graph untouched, including on error. A successful no-op has changed=false and no notices; version increments exactly once only when changed. The engine alone sets lastSavedAt and updatedAt to context.now on room creation and every changed transition; no-ops preserve both. Runtime saves changed states synchronously, and neither runtime nor persistence alters these timestamps. Score commits, adjustments and invalidations each increment scoreRevision once and clear all earlier tiebreak results. */
export interface Engine {
  createRoom(input: CreateRoomInput, context: EngineContext): TransitionResult;
  /** Pure query, without mutation or a bound receiver. A type is listed if and only if a well-formed command of that type would not be refused with INVALID_STATE in this state; payload-specific refusals such as an unknown team id are out of scope. This is the sole source of HostView.legalCommands. */
  getLegalHostCommandTypes(state: Readonly<RoomState>): HostCommand['type'][];
  /** Existing deviceId returns the existing playerId and installs input.tokenHash (a safe credential rotation); identical repeated input is a no-op. Never duplicate the player or emit another joined notice. */
  registerPlayer(state: Readonly<RoomState>, input: RegisterPlayerInput, context: EngineContext): TransitionResult<{ playerId: string; existing: boolean }>;
  applyHostCommand(state: Readonly<RoomState>, command: HostCommand, actor: { sessionId: string }, context: EngineContext): TransitionResult;
  applyPlayerCommand(state: Readonly<RoomState>, playerId: string, command: PlayerCommand, context: EngineContext): TransitionResult;
  /** Stale expiry (different question/attempt/deadline) is a no-op. Restored running timers pause at max(0, deadlineAt-lastSavedAt), using the input state's lastSavedAt before stamping the changed output state. */
  applySystemEvent(state: Readonly<RoomState>, event: SystemEvent, context: EngineContext): TransitionResult;
}
export interface EngineDependencies { scoring: Scoring }
export type EngineFactory = (dependencies: EngineDependencies) => Engine;
