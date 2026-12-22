import { z } from 'zod';
import type { Ack, HostCommand, HostCommandData, PlayerCommand } from './commands';
import { idSchema } from './commands';
import type { RoundId } from './constants';
import { ROOM_CODE_PATTERN } from './identity';
import type { RoomView } from './views';

export const roomCodeSchema = z.string().trim().toUpperCase().regex(ROOM_CODE_PATTERN);
export const secretTokenSchema = z.string().min(22).max(512);
export const handshakeAuthSchema = z.discriminatedUnion('role', [
  z.object({ role: z.literal('host'), roomCode: roomCodeSchema, hostToken: secretTokenSchema }).strict(),
  z.object({ role: z.literal('display'), roomCode: roomCodeSchema }).strict(),
  z.object({ role: z.literal('player'), roomCode: roomCodeSchema, playerToken: secretTokenSchema }).strict(),
]);
export type HandshakeAuth = z.infer<typeof handshakeAuthSchema>;
export type NoticeAudience = { kind: 'room' } | { kind: 'host' } | { kind: 'display' } | { kind: 'team'; teamId: string } | { kind: 'player'; playerId: string };
export type RoomNoticePayload =
  | { type: 'player.joined' | 'player.left'; playerId: string }
  | { type: 'team.updated'; teamId: string }
  | { type: 'captain.changed'; teamId: string; playerId: string | null }
  | { type: 'registration.opened' | 'registration.locked' | 'game.started' | 'game.completed' | 'leaderboard.shown' }
  | { type: 'round.started'; roundId: RoundId }
  | { type: 'question.presented' | 'bidding.opened' | 'bidding.closed' | 'bids.revealed' | 'price.revealed' | 'scores.updated'; questionId: string; attempt: 1 | 2 }
  | { type: 'bid.locked'; questionId: string; teamId: string; attempt: 1 | 2 };
export type Notice = { id: string; at: number } & (
  | { audience: NoticeAudience; event: RoomNoticePayload }
  | { audience: { kind: 'team'; teamId: string }; event: { type: 'suggestion.received'; questionId: string; playerId: string } }
  | { audience: { kind: 'display' }; event: { type: 'display.reload' } }
);
export interface ClientToServerEvents {
  'host:command': (command: HostCommand, acknowledge: (ack: Ack<HostCommandData>) => void) => void;
  'player:command': (command: PlayerCommand, acknowledge: (ack: Ack) => void) => void;
  'time:sync': (acknowledge: (serverNow: number) => void) => void;
}
export interface ServerToClientEvents { state: (view: RoomView) => void; notice: (notice: Notice) => void }
export type InterServerEvents = Record<never, never>;
export type SocketIdentity = { role: 'host'; roomCode: string; sessionId: string } | { role: 'display'; roomCode: string } | { role: 'player'; roomCode: string; playerId: string };
export interface SocketData { identity: SocketIdentity }
export const deviceIdSchema = idSchema;
