import type { Server as HttpServer } from 'node:http';
import type {
  Ack, CreateRoomRequest, CreateRoomResponse, ExportJsonResponse, HandshakeAuth, HostCommand, HostCommandData,
  JoinRequest, JoinResponse, ListRoomsResponse, Notice, PlayerCommand, PublicRoomResponse, RejoinRequest,
  RoomView, SocketIdentity,
} from '../../../shared/src/index';
import type { AppConfig } from '../config';
import type { RoomState } from '../domain/room-state';
import type { Engine } from './engine';
import type { ContentRepository, HostAuth } from './http';
import type { PersistenceStore } from './persistence';
import type { Views } from './views';

export interface RuntimeDependencies { config: AppConfig; engine: Engine; views: Views; store: PersistenceStore; content: ContentRepository; auth: HostAuth }
/** Use shared buildPlayerPageUrl for both the QR join URL (without a token) and HostCommandData.rejoin.rejoinUrl (with its one-time token). */
export interface RoomManager {
  /** Restore every non-ended room through room.restored, save paused state, schedule no timers until resumed. */
  restore(): void;
  createRoom(input: CreateRoomRequest): Ack<CreateRoomResponse>;
  listRooms(): ListRoomsResponse;
  publicRoom(roomCode: string): Ack<PublicRoomResponse>;
  /** Public join for humans and bots; derive RegisterPlayerInput.isBot solely from input.deviceId.startsWith(BOT_DEVICE_ID_PREFIX), case-sensitively. The flag is cosmetic and identifies players for removal; it grants no permissions. */
  join(roomCode: string, input: JoinRequest): Ack<JoinResponse>;
  rejoin(roomCode: string, input: RejoinRequest): Ack<JoinResponse>;
  /** Rejoin-link retry acknowledgements must be reproducible after restart: derive the one-time token with a persisted random HMAC key plus sessionId/commandId, and store only its hash in the room. */
  applyHostCommand(roomCode: string, sessionId: string, command: HostCommand): Ack<HostCommandData>;
  applyPlayerCommand(roomCode: string, playerId: string, command: PlayerCommand): Ack;
  exportRoom(roomCode: string): Ack<ExportJsonResponse>;
  /** Returns a detached snapshot for internal host-authorized export/testing only; never a socket payload. */
  getRoom(roomCode: string): RoomState | null;
  /** Track socket count per player, not just one boolean; disconnected means last socket left. */
  setPresence(roomCode: string, playerId: string, connectionId: string, connected: boolean): void;
  project(identity: SocketIdentity): RoomView;
  /** Called after durable save only; one subscription receives state changes and audience-scoped notices. */
  subscribe(listener: (roomCode: string, notices: readonly Notice[]) => void): () => void;
}
export interface SocketGateway {
  attach(server: HttpServer): void;
  authenticate(auth: HandshakeAuth): Ack<SocketIdentity>;
  close(): void;
}
export interface Runtime { rooms: RoomManager; gateway: SocketGateway; close(): void }
export type RuntimeFactory = (dependencies: RuntimeDependencies) => Runtime;
