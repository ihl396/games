import { vi } from 'vitest';
import type { Ack, DisplayView, Notice, SnapshotBase } from '../../../shared/src/index';
import type { Engine, EngineContext, TransitionResult } from '../contracts/engine';
import type { RuntimeDependencies } from '../contracts/runtime';
import type { ViewExtras, Views } from '../contracts/views';
import type { RoomState } from '../domain/room-state';
import { readConfig } from '../config';
import { createFixtureLineup, createLobbyFixture } from '../testing/fixtures';
import { hashToken } from './credentials';

export const HOST_TOKEN = 'test-host-token-with-at-least-128-bits';
export const playerToken = (id: string) => `test-player-credential-for-${id}`;
export function withTokens(state = createLobbyFixture()): RoomState {
  for (const player of Object.values(state.players)) player.tokenHash = hashToken(playerToken(player.id));
  return state;
}
export function dataOf<T>(ack: Ack<T>): T {
  if (!ack.ok) throw new Error(`${ack.error.code}: ${ack.error.message}`);
  if (ack.data === undefined) throw new Error('Missing acknowledgement data');
  return ack.data;
}
export function changed(state: Readonly<RoomState>, context: EngineContext, edit: (next: RoomState) => void = () => {}, notices: Notice[] = []): TransitionResult {
  const next: RoomState = structuredClone(state);
  edit(next);
  next.version++;
  next.updatedAt = context.now;
  next.lastSavedAt = context.now;
  return { ok: true, state: next, changed: true, notices };
}
export function unchanged(state: Readonly<RoomState>): TransitionResult {
  return { ok: true, state: structuredClone(state), changed: false, notices: [] };
}

/** Deliberately small scripted doubles: no sibling implementation or production game rules. */
export function doubles(initial: RoomState[] = [withTokens()]) {
  const saved = new Map(initial.map(state => [state.roomCode, structuredClone(state)]));
  const config = new Map<string, string>();
  const store = {
    saveRoom: vi.fn((state: Readonly<RoomState>) => { saved.set(state.roomCode, structuredClone(state)); }),
    loadRoom: vi.fn((code: string) => structuredClone(saved.get(code) ?? null)),
    loadNonEndedRooms: vi.fn(() => structuredClone([...saved.values()].filter(state => state.phase !== 'ended'))),
    loadBank: vi.fn<RuntimeDependencies['store']['loadBank']>(bank => structuredClone(bank)),
    saveBank: vi.fn(), resetBank: vi.fn(), saveHostSession: vi.fn(), findHostSession: vi.fn(() => null), deleteHostSession: vi.fn(),
    getConfig: vi.fn((key: string) => config.get(key) ?? null),
    setConfig: vi.fn((key: string, value: string) => { config.set(key, value); }), close: vi.fn(),
  } satisfies RuntimeDependencies['store'];
  const engine = {
    createRoom: vi.fn<Engine['createRoom']>((input, ctx) => {
      const state = createLobbyFixture();
      state.players = {}; state.teams = {}; state.roomCode = input.roomCode;
      state.settings = input.settings; state.lineup = input.lineup;
      state.createdAt = ctx.now; state.updatedAt = ctx.now; state.lastSavedAt = ctx.now; state.version = 0;
      return { ok: true, state, changed: true, notices: [] };
    }),
    getLegalHostCommandTypes: vi.fn<Engine['getLegalHostCommandTypes']>(() => ['registration.set']),
    registerPlayer: vi.fn<Engine['registerPlayer']>((state, input, ctx) => {
      const existing = Object.values(state.players).find(player => player.deviceId === input.deviceId);
      const id = existing?.id ?? ctx.nextId('player');
      const result = changed(state, ctx, next => {
        next.players[id] = existing ? { ...existing, tokenHash: input.tokenHash } : {
          id, ...input, removedAt: null, joinedAt: ctx.now, teamJoinedAt: null, teamId: null, rejoin: null,
        };
      });
      return result.ok ? { ...result, data: { playerId: id, existing: !!existing } } : result;
    }),
    applyHostCommand: vi.fn<Engine['applyHostCommand']>((state, command, actor, ctx) => {
      const receipt = state.commandReceipts.find(item => item.actorKey === `host:${actor.sessionId}` && item.commandId === command.commandId);
      if (receipt) return receipt.fingerprint === JSON.stringify(command) ? unchanged(state) : { ok: false, error: { code: 'CONFLICT', message: 'Command id reused' } };
      return changed(state, ctx, next => {
        if (command.type === 'registration.set') next.registrationOpen = command.open;
        if (command.type === 'player.issueRejoin') next.players[command.playerId]!.rejoin = ctx.rejoinCredential!;
        if (command.type === 'player.remove') {
          next.players[command.playerId]!.removedAt = ctx.now;
          next.players[command.playerId]!.teamId = null;
        }
        next.commandReceipts.push({ actorKey: `host:${actor.sessionId}`, commandId: command.commandId, at: ctx.now, fingerprint: JSON.stringify(command), data: null });
      }, command.type === 'display.reload' ? [{ id: ctx.nextId('notice'), at: ctx.now, audience: { kind: 'display' }, event: { type: 'display.reload' } }] : []);
    }),
    applyPlayerCommand: vi.fn<Engine['applyPlayerCommand']>((state, _playerId, _command, ctx) => changed(state, ctx)),
    applySystemEvent: vi.fn<Engine['applySystemEvent']>((state, event, ctx) => {
      if (event.type === 'room.restored') {
        if (state.activeQuestion?.timer.status !== 'running') return unchanged(state);
        return changed(state, ctx, next => {
          const timer = state.activeQuestion!.timer;
          if (timer.status === 'running') next.activeQuestion!.timer = {
            status: 'paused', durationMs: timer.durationMs, remainingMs: Math.max(0, timer.deadlineAt - state.lastSavedAt),
          };
        });
      }
      if (event.type === 'countdown.expired') {
        const active = state.activeQuestion;
        if (!active || active.questionId !== event.questionId || active.attempt !== event.attempt || active.timer.status !== 'running' || active.timer.deadlineAt !== event.deadlineAt) return unchanged(state);
        return changed(state, ctx, next => {
          next.activeQuestion!.stage = 'closed';
          next.activeQuestion!.timer = { status: 'expired', durationMs: active.timer.durationMs };
        });
      }
      const player = state.players[event.playerId];
      if (!player?.rejoin || player.rejoin.expiresAt < ctx.now || player.rejoin.tokenHash !== event.rejoinTokenHash) return { ok: false, error: { code: 'UNAUTHORIZED', message: 'Expired or consumed' } };
      return changed(state, ctx, next => { next.players[event.playerId]!.tokenHash = event.newTokenHash; next.players[event.playerId]!.rejoin = null; });
    }),
  } satisfies Engine;
  function base(state: Readonly<RoomState>, extras: ViewExtras): SnapshotBase {
    return {
      roomCode: state.roomCode, version: state.version, serverNow: extras.serverNow, phase: state.phase,
      registrationOpen: state.registrationOpen, settings: structuredClone(state.settings),
      teams: Object.values(state.teams).filter(team => team.deletedAt === null).map(({ id, name, colour, icon, memberIds, captainId, totalPoints }) => ({ id, name, colour, icon, memberIds: [...memberIds], captainId, totalPoints })),
      players: Object.values(state.players).filter(player => player.removedAt === null).map(({ id, name, teamId, isBot }) => ({ id, name, teamId, isBot })),
      leaderboard: [], round: null, joinUrl: extras.joinUrl, final: null, tiebreakResults: [],
    };
  }
  const views = {
    projectHost: vi.fn<Views['projectHost']>((state, extras) => ({
      ...base(state, extras), role: 'host', activeQuestion: null, lineup: structuredClone(state.lineup), auditLog: [], history: [], legalCommands: ['registration.set'],
      players: base(state, extras).players.map(player => ({ ...player, connected: extras.presence[player.id] ?? false,
        joinedAt: state.players[player.id]!.joinedAt, hasSession: true, rejoinExpiresAt: state.players[player.id]!.rejoin?.expiresAt ?? null })),
    })),
    projectDisplay: vi.fn<Views['projectDisplay']>((state, extras): DisplayView => ({ ...base(state, extras), role: 'display', activeQuestion: null })),
    projectPlayer: vi.fn<Views['projectPlayer']>((state, playerId, extras) => {
      const player = state.players[playerId];
      if (!player || player.removedAt !== null) throw new Error('Unknown player');
      return {
        ...base(state, extras), role: 'player', playerId, activeQuestion: null,
        ownTeam: player.teamId ? {
          teamId: player.teamId, lockedBid: state.activeQuestion?.currentAttempt.lockedBids[player.teamId]?.value ?? null,
          suggestions: Object.values(state.activeQuestion?.currentAttempt.suggestions[player.teamId] ?? {}), canClaimCaptain: false,
        } : null,
      };
    }),
  } satisfies Views;
  const auth = {
    initialize: vi.fn(), login: vi.fn<RuntimeDependencies['auth']['login']>(() => ({ ok: true, data: { hostToken: HOST_TOKEN } })),
    verify: vi.fn((token: string) => token === HOST_TOKEN ? { id: 'host-session', tokenHash: hashToken(token), createdAt: 0, expiresAt: null } : null),
    network: vi.fn<RuntimeDependencies['auth']['network']>(settings => ({ lanBaseUrls: ['http://192.0.2.1:3000'], publicBaseUrl: settings?.publicBaseUrl ?? 'http://192.0.2.1:3000' })),
  } satisfies RuntimeDependencies['auth'];
  const content = {
    loadBank: vi.fn(), validateBank: vi.fn(), replaceBank: vi.fn(), resetBank: vi.fn(),
    resolveLineup: vi.fn(() => createFixtureLineup()), lookupMedia: vi.fn(), saveImage: vi.fn(),
  } satisfies RuntimeDependencies['content'];
  return { saved, config, store, engine, views, auth, content,
    dependencies: { config: readConfig({ PORT: '0', DATA_DIR: '/tmp/runtime-unused' }), engine, store, content, views, auth } satisfies RuntimeDependencies,
  };
}
