import { performance } from 'node:perf_hooks';
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import { handshakeAuthSchema, hostCommandSchema, playerCommandSchema } from '../../../shared/src/index';
import type {
  ClientToServerEvents, InterServerEvents, Notice, ServerToClientEvents, SocketData, SocketIdentity,
} from '../../../shared/src/index';
import type { HostAuth } from '../contracts/http';
import type { RoomManager, SocketGateway } from '../contracts/runtime';
import type { RoomState } from '../domain/room-state';
import { hashToken, matchesHash } from './credentials';
import { failure, safely } from './errors';

// Each socket has its own burst and refill: a party's simultaneous bids never share a bucket.
export const COMMAND_BURST = 40;
export const COMMANDS_PER_SECOND = 20;

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
type GameServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

export function createGateway(rooms: RoomManager, auth: HostAuth): SocketGateway {
  let io: GameServer | undefined;
  let attached: Parameters<SocketGateway['attach']>[0] | undefined;
  let unsubscribe: (() => void) | undefined;
  let closed = false;
  const playerHashes = new WeakMap<GameSocket, string>();
  const ready = new Set<GameSocket>();

  const authenticate: SocketGateway['authenticate'] = input => safely<SocketIdentity>(() => {
    if (closed) return failure('INTERNAL', 'Gateway is closed.');
    const parsed = handshakeAuthSchema.safeParse(input);
    if (!parsed.success) return failure('BAD_REQUEST', 'Invalid socket handshake.');
    const credential = parsed.data;
    const state = rooms.getRoom(credential.roomCode);
    if (!state) return failure('ROOM_NOT_FOUND', 'Room not found.');
    if (credential.role === 'display') return { ok: true, data: { role: 'display', roomCode: state.roomCode } };
    if (credential.role === 'host') {
      const session = auth.verify(credential.hostToken);
      return session ? { ok: true, data: { role: 'host', roomCode: state.roomCode, sessionId: session.id } }
        : failure('UNAUTHORIZED', 'Invalid host credential.');
    }
    const hash = hashToken(credential.playerToken);
    const player = Object.values(state.players).find(candidate => candidate.removedAt === null && matchesHash(hash, candidate.tokenHash));
    return player ? { ok: true, data: { role: 'player', roomCode: state.roomCode, playerId: player.id } }
      : failure('UNAUTHORIZED', 'Invalid player credential.');
  });

  function sendState(socket: GameSocket, players: RoomState['players'] | undefined): boolean {
    const identity = socket.data.identity;
    try {
      if (identity.role === 'player') {
        const player = players?.[identity.playerId];
        if (!player || player.removedAt !== null || !matchesHash(playerHashes.get(socket) ?? '', player.tokenHash)) {
          socket.disconnect(true);
          return false;
        }
      }
      socket.emit('state', rooms.project(identity));
      return true;
    } catch {
      // Fail closed: a broken projection never falls back to a more privileged snapshot.
      socket.disconnect(true);
      return false;
    }
  }

  function receives(identity: SocketIdentity, notice: Notice, teamId: string | null): boolean {
    switch (notice.audience.kind) {
      case 'room': return true;
      case 'host': return identity.role === 'host';
      case 'display': return identity.role === 'display';
      case 'player': return identity.role === 'player' && identity.playerId === notice.audience.playerId;
      case 'team': return identity.role === 'player' && teamId === notice.audience.teamId;
    }
  }

  return {
    authenticate,
    attach(server) {
      if (closed) throw new Error('Gateway is closed');
      if (attached === server) return;
      if (attached) throw new Error('Gateway is already attached');
      attached = server;
      io = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(server, {
        serveClient: false, maxHttpBufferSize: 64 * 1024,
      });
      io.use((socket, next) => {
        const credential: unknown = socket.handshake.auth;
        const parsed = handshakeAuthSchema.safeParse(credential);
        const result = parsed.success ? authenticate(parsed.data) : failure('BAD_REQUEST', 'Invalid socket handshake.');
        // Socket.IO retains handshake.auth for the connection's lifetime unless cleared.
        socket.handshake.auth = {};
        if (!result.ok || !result.data) {
          const error = result.ok ? failure('INTERNAL', 'Authentication returned no identity.').error : result.error;
          next(Object.assign(new Error(error.message), { data: error }));
          return;
        }
        socket.data.identity = result.data;
        if (parsed.success && parsed.data.role === 'player') playerHashes.set(socket, hashToken(parsed.data.playerToken));
        next();
      });
      unsubscribe = rooms.subscribe((roomCode, notices) => {
        // getRoom clones the entire lineup. Share one detached roster for this
        // synchronous broadcast, keeping socket authorization and projections individual.
        const players = rooms.getRoom(roomCode)?.players;
        for (const socket of [...ready]) {
          const identity = socket.data.identity;
          if (identity.roomCode !== roomCode || !sendState(socket, players)) continue;
          const teamId = identity.role === 'player' ? players?.[identity.playerId]?.teamId ?? null : null;
          for (const notice of notices) if (receives(identity, notice, teamId)) socket.emit('notice', notice);
        }
      });
      io.on('connection', socket => {
        const identity = socket.data.identity;
        let tokens = COMMAND_BURST;
        let lastRefill = performance.now();
        const consume = (): boolean => {
          const now = performance.now();
          tokens = Math.min(COMMAND_BURST, tokens + Math.max(0, now - lastRefill) * COMMANDS_PER_SECOND / 1000);
          lastRefill = now;
          if (tokens < 1) return false;
          tokens--;
          return true;
        };
        socket.on('disconnect', () => {
          ready.delete(socket);
          playerHashes.delete(socket);
          if (identity.role === 'player') rooms.setPresence(identity.roomCode, identity.playerId, socket.id, false);
        });
        socket.on('host:command', (command, acknowledge) => {
          const result = safely(() => {
            if (!consume()) return failure('RATE_LIMITED', 'Too many commands. Please try again shortly.');
            if (identity.role !== 'host') return failure('FORBIDDEN', 'A host connection is required.');
            const parsed = hostCommandSchema.safeParse(command);
            if (!parsed.success) return failure('BAD_REQUEST', 'Invalid host command.');
            return rooms.applyHostCommand(identity.roomCode, identity.sessionId, parsed.data);
          });
          if (typeof acknowledge === 'function') acknowledge(result);
        });
        socket.on('player:command', (command, acknowledge) => {
          const result = safely(() => {
            if (!consume()) return failure('RATE_LIMITED', 'Too many commands. Please try again shortly.');
            if (identity.role !== 'player') return failure('FORBIDDEN', 'A player connection is required.');
            const parsed = playerCommandSchema.safeParse(command);
            if (!parsed.success) return failure('BAD_REQUEST', 'Invalid player command.');
            return rooms.applyPlayerCommand(identity.roomCode, identity.playerId, parsed.data);
          });
          if (typeof acknowledge === 'function') acknowledge(result);
        });
        socket.on('time:sync', acknowledge => { if (typeof acknowledge === 'function') acknowledge(Date.now()); });
        // Establish presence before the initial snapshot; the new socket is not in the fanout yet.
        if (identity.role === 'player') rooms.setPresence(identity.roomCode, identity.playerId, socket.id, true);
        const players = identity.role === 'player' ? rooms.getRoom(identity.roomCode)?.players : undefined;
        if (sendState(socket, players)) ready.add(socket);
      });
    },
    close() {
      if (closed) return;
      closed = true;
      unsubscribe?.();
      io?.disconnectSockets(true);
      void io?.close();
      ready.clear();
    },
  };
}
