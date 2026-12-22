import { z } from 'zod';
import type { AppError } from './commands';
import type { BankValidationIssue, QuestionBank } from './content';
import type { RoomPhase } from './constants';
import { gameSettingsPatchSchema } from './settings';
import { deviceIdSchema, roomCodeSchema, secretTokenSchema } from './protocol';
import type { HostView } from './views';

export const PAGE_ROUTES = { join: '/', player: '/play/:roomCode', display: '/display/:roomCode', host: '/host' } as const;
export const REJOIN_TOKEN_QUERY_PARAM = 'rejoinToken';
/** Canonical join/rejoin link: <base path>/play/<uppercase room code>[?rejoinToken=<encoded token>]. Base query and fragment are not carried over. */
export function buildPlayerPageUrl(baseUrl: string, roomCode: string, rejoinToken?: string): string {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${PAGE_ROUTES.player.replace(':roomCode', encodeURIComponent(roomCodeSchema.parse(roomCode)))}`;
  url.search = '';
  url.hash = '';
  if (rejoinToken !== undefined) url.searchParams.set(REJOIN_TOKEN_QUERY_PARAM, rejoinToken);
  return url.href;
}
/** Accepts a browser/router location or URL; returns the decoded token, or null when absent. */
export function parseRejoinToken(location: { search: string }): string | null {
  return new URLSearchParams(location.search).get(REJOIN_TOKEN_QUERY_PARAM);
}
/** Express-compatible templates; replace :code/:file with encodeURIComponent at the edge. */
export const REST_ROUTES = {
  health: '/api/health', hostLogin: '/api/host/login', hostVerify: '/api/host/verify', hostNetwork: '/api/host/network',
  rooms: '/api/rooms', roomPublic: '/api/rooms/:code/public', players: '/api/rooms/:code/players', rejoin: '/api/rooms/:code/rejoin',
  announcement: '/api/rooms/:code/announcement',
  exportJson: '/api/rooms/:code/export.json', exportCsv: '/api/rooms/:code/export.csv', bots: '/api/rooms/:code/bots',
  bank: '/api/host/bank', bankReset: '/api/host/bank/reset', images: '/api/host/images', media: '/media/:file',
} as const;
export function roomRoute(route: string, code: string): string { return route.replace(':code', encodeURIComponent(code)); }
export interface ErrorResponse { error: AppError }
export interface HealthResponse { ok: true; version: string; uptimeSeconds: number }
export const hostLoginRequestSchema = z.object({ password: z.string().min(1).max(1024) }).strict();
export type HostLoginRequest = z.infer<typeof hostLoginRequestSchema>;
export interface HostLoginResponse { hostToken: string }
export interface HostVerifyResponse { ok: true }
export interface HostNetworkResponse { lanBaseUrls: string[]; publicBaseUrl: string }
export interface RoomSummary { roomCode: string; phase: RoomPhase; registrationOpen: boolean; teamCount: number; playerCount: number; createdAt: number; updatedAt: number }
export interface ListRoomsResponse { rooms: RoomSummary[] }
export const createRoomRequestSchema = z.object({ settings: gameSettingsPatchSchema.optional() }).strict();
export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;
export interface CreateRoomResponse { roomCode: string }
/** Nonexistent rooms return ROOM_NOT_FOUND (404), never a fabricated public room. */
export interface PublicRoomResponse {
  roomCode: string; phase: RoomPhase; registrationOpen: boolean;
  teams: { id: string; name: string; freeSeats: number }[]; canCreateTeam: boolean;
}
/** MP3 bytes for the current public line, or no content if silent, missing or stale. */
export type AnnouncementResponse = ArrayBuffer | null;
export const joinRequestSchema = z.object({ name: z.string().min(1).max(256), deviceId: deviceIdSchema }).strict();
/** Public join for humans and bots alike. Runtime derives isBot solely from deviceId.startsWith(BOT_DEVICE_ID_PREFIX), case-sensitively; no isBot field is accepted. The marker grants no permissions. */
export type JoinRequest = z.infer<typeof joinRequestSchema>;
export interface JoinResponse { playerId: string; playerToken: string }
export const rejoinRequestSchema = z.object({ rejoinToken: secretTokenSchema }).strict();
export type RejoinRequest = z.infer<typeof rejoinRequestSchema>;
export type RejoinResponse = JoinResponse;
export interface ExportScoreEvent {
  id: string; teamId: string; questionId: string | null; attempt: number | null;
  points: number; reason: string; void: boolean; createdAt: number;
}
export interface ExportJsonResponse { schemaVersion: 1; exportedAt: number; room: HostView; scoreLedger: ExportScoreEvent[] }
export type ExportCsvResponse = string;
export const addBotsRequestSchema = z.object({ count: z.number().int().min(1).max(80).default(22) }).strict();
export type AddBotsRequest = z.infer<typeof addBotsRequestSchema>;
export interface BotsResponse { playerIds: string[] }
export type GetBankResponse = QuestionBank;
export type ReplaceBankRequest = QuestionBank;
export interface ReplaceBankResponse { ok: true }
export type ResetBankResponse = QuestionBank;
export interface ValidateBankResponse { valid: boolean; issues: BankValidationIssue[] }
/** Multipart field is `image`; bytes never pass through JSON. */
export interface UploadImageRequest { field: 'image'; filename: string; mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; bytes: Uint8Array }
export interface UploadImageResponse { filename: string }
export interface MediaResponse { contentType: string; bytes: Uint8Array }
/** GET/DELETE requests without payload intentionally have no body DTO. Host REST uses Authorization: Bearer <hostToken>. */
export interface RestContract {
  'GET /api/health': { response: HealthResponse };
  'POST /api/host/login': { request: HostLoginRequest; response: HostLoginResponse };
  'GET /api/host/verify': { response: HostVerifyResponse };
  'GET /api/host/network': { response: HostNetworkResponse };
  'GET /api/rooms': { response: ListRoomsResponse };
  'POST /api/rooms': { request: CreateRoomRequest; response: CreateRoomResponse };
  'GET /api/rooms/:code/public': { response: PublicRoomResponse };
  'GET /api/rooms/:code/announcement': { query: { version?: number }; response: AnnouncementResponse };
  'POST /api/rooms/:code/players': { request: JoinRequest; response: JoinResponse };
  'POST /api/rooms/:code/rejoin': { request: RejoinRequest; response: RejoinResponse };
  'GET /api/rooms/:code/export.json': { response: ExportJsonResponse };
  'GET /api/rooms/:code/export.csv': { response: ExportCsvResponse };
  'POST /api/rooms/:code/bots': { request: AddBotsRequest; response: BotsResponse };
  'DELETE /api/rooms/:code/bots': { response: BotsResponse };
  'GET /api/host/bank': { response: GetBankResponse };
  'PUT /api/host/bank': { request: ReplaceBankRequest; response: ReplaceBankResponse };
  'POST /api/host/bank/reset': { response: ResetBankResponse };
  'POST /api/host/images': { request: UploadImageRequest; response: UploadImageResponse };
  'GET /media/:file': { response: MediaResponse };
}
