import { randomInt, randomUUID } from 'node:crypto';
import {
  BOT_DEVICE_ID_PREFIX, buildPlayerPageUrl, createRoomRequestSchema, defaultGameSettings,
  gameSettingsSchema, generateRoomCode, hostCommandSchema, joinRequestSchema, normaliseRoomCode,
  playerCommandSchema, rejoinRequestSchema,
} from '../../../shared/src/index';
import type { Ack, HostCommandData, Notice, SocketIdentity } from '../../../shared/src/index';
import type { EngineContext, SystemEvent, TransitionResult } from '../contracts/engine';
import type { RoomManager, RuntimeDependencies } from '../contracts/runtime';
import type { ViewExtras } from '../contracts/views';
import type { RoomState } from '../domain/room-state';
import { hashToken, matchesHash, newToken, rejoinToken, REJOIN_LIFETIME_MS } from './credentials';
import { failure, safely } from './errors';

export function createRoomManager({ engine, store, content, auth, views }: RuntimeDependencies): { rooms: RoomManager; close(): void } {
  const states = new Map<string, RoomState>();
  const presence = new Map<string, Map<string, Set<string>>>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<Parameters<RoomManager['subscribe']>[0]>();
  const mutating = new Set<string>();
  const publications: { roomCode: string; notices: readonly Notice[] }[] = [];
  let publishing = false;
  let closed = false;

  function load(code: string): RoomState | null {
    if (closed) return null;
    const roomCode = normaliseRoomCode(code);
    const cached = states.get(roomCode);
    if (cached) return cached;
    const saved = store.loadRoom(roomCode);
    if (saved) states.set(roomCode, structuredClone(saved));
    return states.get(roomCode) ?? null;
  }

  function connected(roomCode: string, playerId: string): boolean {
    return (presence.get(roomCode)?.get(playerId)?.size ?? 0) > 0;
  }

  function context(roomCode: string): EngineContext {
    return {
      now: Date.now(), nextId: kind => `${kind}-${randomUUID()}`,
      presence: { isPlayerConnected: playerId => connected(roomCode, playerId) },
    };
  }

  function publish(roomCode: string, notices: readonly Notice[]): void {
    publications.push({ roomCode, notices });
    if (publishing) return;
    publishing = true;
    try {
      while (publications.length && !closed) {
        const publication = publications.shift()!;
        for (const listener of [...listeners]) {
          // Delivery errors cannot roll back a durable transition or starve other subscribers.
          try { listener(publication.roomCode, structuredClone(publication.notices)); } catch { /* Isolate a failed subscriber. */ }
        }
      }
    } finally { publishing = false; }
  }

  function cancelTimer(roomCode: string): void {
    const handle = timers.get(roomCode);
    if (handle !== undefined) clearTimeout(handle);
    timers.delete(roomCode);
  }

  function armTimer(state: RoomState, minimumDelay = 0): void {
    cancelTimer(state.roomCode);
    const active = state.activeQuestion;
    if (closed || state.phase === 'ended' || active?.timer.status !== 'running') return;
    const event: SystemEvent = {
      type: 'countdown.expired', questionId: active.questionId,
      attempt: active.attempt, deadlineAt: active.timer.deadlineAt,
    };
    const delay = Math.min(2_147_483_647, Math.max(minimumDelay, event.deadlineAt + state.settings.bidGraceMs - Date.now(), 0));
    const handle = setTimeout(() => {
      if (closed) return;
      if (timers.get(state.roomCode) === handle) timers.delete(state.roomCode);
      const result = mutate(state.roomCode, current => commit(engine.applySystemEvent(current, event, context(state.roomCode))));
      // Retry from the still-durable state on failure; also handles early/stale no-op expiries.
      const current = states.get(state.roomCode);
      if (current && !timers.has(state.roomCode)) armTimer(current, result.ok ? 1 : 1000);
    }, delay);
    handle.unref();
    timers.set(state.roomCode, handle);
  }

  function commit<T>(result: TransitionResult<T>): Ack<T> {
    if (!result.ok) return result;
    if (result.changed) {
      const next = structuredClone(result.state);
      store.saveRoom(next);
      states.set(next.roomCode, next);
      for (const playerId of presence.get(next.roomCode)?.keys() ?? []) {
        if (next.players[playerId]?.removedAt !== null) presence.get(next.roomCode)?.delete(playerId);
      }
      armTimer(next);
      publish(next.roomCode, result.notices);
    }
    return result.data === undefined ? { ok: true } : { ok: true, data: result.data };
  }

  /** All contracts here are synchronous: no await may split read/engine/save/install/publish.
   * Network arrivals therefore run to completion in order. Reject recursive mutations from
   * internal callbacks, which cannot be queued while also returning a synchronous Ack.
   */
  function mutate<T>(code: string, operation: (state: RoomState) => Ack<T>): Ack<T> {
    return safely(() => {
      if (closed) return failure('INTERNAL', 'Runtime is closed.');
      const roomCode = normaliseRoomCode(code);
      if (mutating.has(roomCode)) return failure('CONFLICT', 'A room mutation is already in progress.');
      const state = load(roomCode);
      if (!state) return failure('ROOM_NOT_FOUND', 'Room not found.');
      mutating.add(roomCode);
      try { return operation(state); } finally { mutating.delete(roomCode); }
    });
  }

  function extras(state: RoomState): ViewExtras {
    return {
      presence: Object.fromEntries(Object.keys(state.players).map(id => [id, connected(state.roomCode, id)])),
      serverNow: Date.now(), mediaBaseUrl: '/media',
      joinUrl: buildPlayerPageUrl(auth.network(state.settings).publicBaseUrl, state.roomCode),
    };
  }

  function project(identity: SocketIdentity) {
    const state = load(identity.roomCode);
    if (!state) throw new Error('Room not found');
    const viewExtras = extras(state);
    switch (identity.role) {
      case 'host': return views.projectHost(state, viewExtras);
      case 'display': return views.projectDisplay(state, viewExtras);
      case 'player': {
        if (state.players[identity.playerId]?.removedAt !== null) throw new Error('Player not found');
        return views.projectPlayer(state, identity.playerId, viewExtras);
      }
    }
  }

  const rooms: RoomManager = {
    restore() {
      if (closed) throw new Error('Runtime is closed');
      for (const handle of timers.values()) clearTimeout(handle);
      timers.clear();
      for (const saved of store.loadNonEndedRooms()) {
        const result = engine.applySystemEvent(saved, { type: 'room.restored' }, context(saved.roomCode));
        if (!result.ok) throw new Error(`Could not restore room: ${result.error.code}`);
        const next = structuredClone(result.state);
        store.saveRoom(next);
        states.set(next.roomCode, next);
        if (result.changed) publish(next.roomCode, result.notices);
      }
    },
    createRoom(input) {
      return safely(() => {
        if (closed) return failure('INTERNAL', 'Runtime is closed.');
        const parsed = createRoomRequestSchema.safeParse(input);
        if (!parsed.success) return failure('BAD_REQUEST', 'Invalid room settings.');
        const occupied = [...states.keys(), ...store.loadNonEndedRooms().map(room => room.roomCode)];
        const roomCode = generateRoomCode(randomInt, occupied);
        mutating.add(roomCode);
        try {
          const result = commit(engine.createRoom({
            roomCode, settings: gameSettingsSchema.parse({
              ...defaultGameSettings(), ...Object.fromEntries(Object.entries(parsed.data.settings ?? {}).filter(([, value]) => value !== undefined)),
            }), lineup: content.resolveLineup(),
          }, context(roomCode)));
          return result.ok ? { ok: true, data: { roomCode } } : result;
        } finally { mutating.delete(roomCode); }
      });
    },
    listRooms() {
      const all = new Map(store.loadNonEndedRooms().map(state => [state.roomCode, state]));
      for (const [code, state] of states) all.set(code, state);
      return { rooms: [...all.values()].map(state => ({
        roomCode: state.roomCode, phase: state.phase, registrationOpen: state.registrationOpen,
        teamCount: Object.values(state.teams).filter(team => team.deletedAt === null).length,
        playerCount: Object.values(state.players).filter(player => player.removedAt === null).length,
        createdAt: state.createdAt, updatedAt: state.updatedAt,
      })) };
    },
    publicRoom(code) {
      return safely(() => {
        const state = load(code);
        if (!state) return failure('ROOM_NOT_FOUND', 'Room not found.');
        const teams = Object.values(state.teams).filter(team => team.deletedAt === null);
        return { ok: true, data: {
          roomCode: state.roomCode, phase: state.phase, registrationOpen: state.registrationOpen,
          teams: teams.map(team => ({ id: team.id, name: team.name, freeSeats: Math.max(0, state.settings.teamCapacity - team.memberIds.length) })),
          canCreateTeam: state.registrationOpen && teams.length < state.settings.maxTeams,
        } };
      });
    },
    join(code, input) {
      const parsed = joinRequestSchema.safeParse(input);
      if (!parsed.success) return failure('BAD_REQUEST', 'Invalid join request.');
      return mutate(code, state => {
        const playerToken = newToken();
        const result = commit(engine.registerPlayer(state, {
          ...parsed.data, tokenHash: hashToken(playerToken), isBot: parsed.data.deviceId.startsWith(BOT_DEVICE_ID_PREFIX),
        }, context(state.roomCode)));
        if (!result.ok) return result;
        if (!result.data) return failure('INTERNAL', 'Registration returned no player.');
        return { ok: true, data: { playerId: result.data.playerId, playerToken } };
      });
    },
    rejoin(code, input) {
      const parsed = rejoinRequestSchema.safeParse(input);
      if (!parsed.success) return failure('BAD_REQUEST', 'Invalid rejoin request.');
      return mutate(code, state => {
        const tokenHash = hashToken(parsed.data.rejoinToken);
        const player = Object.values(state.players).find(candidate => candidate.removedAt === null && candidate.rejoin && matchesHash(tokenHash, candidate.rejoin.tokenHash));
        if (!player) return failure('UNAUTHORIZED', 'Invalid rejoin credential.');
        const playerToken = newToken();
        const result = commit(engine.applySystemEvent(state, {
          type: 'player.rejoined', playerId: player.id, rejoinTokenHash: tokenHash, newTokenHash: hashToken(playerToken),
        }, context(state.roomCode)));
        return result.ok ? { ok: true, data: { playerId: player.id, playerToken } } : result;
      });
    },
    applyHostCommand(code, sessionId, command) {
      const parsed = hostCommandSchema.safeParse(command);
      if (!parsed.success) return failure('BAD_REQUEST', 'Invalid host command.');
      return mutate<HostCommandData>(code, state => {
        const command = parsed.data;
        const ctx = context(state.roomCode);
        if (command.type === 'lineup.reload') ctx.reloadedLineup = content.resolveLineup();
        let data: HostCommandData | undefined;
        if (command.type === 'player.issueRejoin') {
          const token = rejoinToken(store, state.roomCode, sessionId, command.commandId);
          const receipt = state.commandReceipts.find(entry => entry.actorKey === `host:${sessionId}` && entry.commandId === command.commandId);
          const expiresAt = (receipt?.at ?? ctx.now) + REJOIN_LIFETIME_MS;
          ctx.rejoinCredential = { tokenHash: hashToken(token), expiresAt };
          data = { rejoin: {
            playerId: command.playerId, expiresAt,
            rejoinUrl: buildPlayerPageUrl(auth.network(state.settings).publicBaseUrl, state.roomCode, token),
          } };
        }
        const result = commit(engine.applyHostCommand(state, command, { sessionId }, ctx));
        return result.ok ? data ? { ok: true, data } : { ok: true } : result;
      });
    },
    applyPlayerCommand(code, playerId, command) {
      const parsed = playerCommandSchema.safeParse(command);
      if (!parsed.success) return failure('BAD_REQUEST', 'Invalid player command.');
      return mutate(code, state => {
        if (state.players[playerId]?.removedAt !== null) return failure('UNAUTHORIZED', 'Player not found.');
        return commit(engine.applyPlayerCommand(state, playerId, parsed.data, context(state.roomCode)));
      });
    },
    exportRoom(code) {
      return safely(() => {
        const state = load(code);
        if (!state) return failure('ROOM_NOT_FOUND', 'Room not found.');
        const viewExtras = extras(state);
        return { ok: true, data: {
          schemaVersion: 1, exportedAt: viewExtras.serverNow, room: views.projectHost(state, viewExtras),
          scoreLedger: state.scoreLedger.map(event => ({
            id: event.id, teamId: event.teamId, questionId: event.source.kind === 'question' ? event.source.questionId : null,
            attempt: event.source.kind === 'question' ? event.source.attempt : null, points: event.points,
            reason: event.source.kind === 'adjustment' ? event.source.reason : 'Question score', void: event.void, createdAt: event.createdAt,
          })),
        } };
      });
    },
    getRoom(code) { const state = load(code); return state ? structuredClone(state) : null; },
    setPresence(code, playerId, connectionId, isConnected) {
      const state = load(code);
      if (!state || state.players[playerId]?.removedAt !== null) return;
      let players = presence.get(state.roomCode);
      if (!players) { players = new Map(); presence.set(state.roomCode, players); }
      const sockets = players.get(playerId) ?? new Set<string>();
      const wasConnected = sockets.size > 0;
      if (isConnected) sockets.add(connectionId); else sockets.delete(connectionId);
      if (sockets.size) players.set(playerId, sockets); else players.delete(playerId);
      // Presence is runtime-only: refresh the saved version without a write or version increment.
      if (wasConnected !== (sockets.size > 0)) publish(state.roomCode, []);
    },
    project,
    subscribe(listener) {
      if (closed) throw new Error('Runtime is closed');
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  return { rooms, close() {
    if (closed) return;
    closed = true;
    for (const handle of timers.values()) clearTimeout(handle);
    timers.clear(); listeners.clear(); presence.clear(); states.clear(); publications.length = 0;
  } };
}
