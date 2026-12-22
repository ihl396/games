import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import type { ExportJsonResponse, HostView, QuestionBank } from '../../../shared/src/index';
import { readConfig } from '../config';
import type { BotsController, HostSession, PersistenceStore, RoomManager, Runtime } from '../contracts/index';
import type { RoomState } from '../domain/room-state';
import { createFinishedFixture, createLobbyFixture } from '../testing/fixtures';
import { createContentRepository, createHostAuth, createHttpApp } from './index';

/** A disk-backed contract double lets auth/content tests reopen state without the sibling store. */
export function testStore(directory: string): PersistenceStore {
  const file = path.join(directory, 'test-store.json');
  type Data = { config: Record<string, string>; sessions: HostSession[]; bank: QuestionBank | null; rooms: Record<string, RoomState> };
  let data: Data;
  try { data = JSON.parse(readFileSync(file, 'utf8')) as Data; } catch { data = { config: {}, sessions: [], bank: null, rooms: {} }; }
  const save = () => writeFileSync(file, JSON.stringify(data));
  return {
    saveRoom: vi.fn(room => { data.rooms[room.roomCode] = structuredClone(room); save(); }),
    loadRoom: vi.fn(code => structuredClone(data.rooms[code] ?? null)),
    loadNonEndedRooms: vi.fn(() => structuredClone(Object.values(data.rooms).filter(room => room.phase !== 'ended'))),
    loadBank: vi.fn(shipped => structuredClone(data.bank ?? shipped)),
    saveBank: vi.fn(bank => { data.bank = structuredClone(bank); save(); }),
    resetBank: vi.fn(() => { data.bank = null; save(); }),
    saveHostSession: vi.fn(session => { data.sessions = data.sessions.filter(item => item.id !== session.id); data.sessions.push(structuredClone(session)); save(); }),
    findHostSession: vi.fn(hash => structuredClone(data.sessions.find(session => session.tokenHash === hash) ?? null)),
    deleteHostSession: vi.fn(id => { data.sessions = data.sessions.filter(session => session.id !== id); save(); }),
    getConfig: vi.fn(key => data.config[key] ?? null),
    setConfig: vi.fn((key, value) => { data.config[key] = value; save(); }),
    close: vi.fn(),
  };
}
export function testConfig() {
  const directory = mkdtempSync(path.join(tmpdir(), 'price-http-'));
  const config = readConfig({ PORT: '3000', DATA_DIR: directory, HOST_PASSWORD: randomUUID() });
  config.clientDistDir = path.join(directory, 'client');
  mkdirSync(path.join(config.clientDistDir, 'assets'), { recursive: true });
  writeFileSync(path.join(config.clientDistDir, 'index.html'), '<!doctype html><div id="root"></div><script src="/assets/app-AbCd1234.js"></script>');
  writeFileSync(path.join(config.clientDistDir, 'assets/app-AbCd1234.js'), 'window.testClient = true;');
  return { directory, config };
}
export function exportFixture(state = createFinishedFixture()): ExportJsonResponse {
  const room: HostView = {
    roomCode: state.roomCode, role: 'host', version: state.version, serverNow: state.updatedAt, phase: state.phase,
    registrationOpen: state.registrationOpen, settings: state.settings, teams: Object.values(state.teams).map(({ id, name, colour, icon, memberIds, captainId, totalPoints }) => ({ id, name, colour, icon, memberIds, captainId, totalPoints })),
    players: [], leaderboard: state.history.at(-1)?.leaderboardAfter ?? [], round: null,
    joinUrl: 'http://192.168.1.2:3000/play/ABC234', final: null, tiebreakResults: state.tiebreakResults,
    activeQuestion: null, lineup: state.lineup, auditLog: [], legalCommands: [],
    history: state.history.map(history => ({ question: history.question, invalidated: history.invalidated,
      attempts: history.attempts.map(attempt => ({ attempt: attempt.number, bids: Object.values(attempt.lockedBids).map(({ teamId, value }) => ({ teamId, value })), allOver: attempt.allOver })), results: history.results })),
  };
  return { schemaVersion: 1, exportedAt: state.updatedAt, room, scoreLedger: state.scoreLedger.map(event => ({
    id: event.id, teamId: event.teamId, questionId: event.source.kind === 'question' ? event.source.questionId : null,
    attempt: event.source.kind === 'question' ? event.source.attempt : null, points: event.points,
    reason: event.source.kind === 'adjustment' ? event.source.reason : 'Question score', void: event.void, createdAt: event.createdAt,
  })) };
}
export function testRuntime(state = createLobbyFixture()): Runtime {
  return {
    rooms: {
      restore: vi.fn(),
      createRoom: vi.fn<RoomManager['createRoom']>(() => ({ ok: true, data: { roomCode: state.roomCode } })),
      listRooms: vi.fn(() => ({ rooms: [{ roomCode: state.roomCode, phase: state.phase, registrationOpen: state.registrationOpen, teamCount: 6, playerCount: 22, createdAt: state.createdAt, updatedAt: state.updatedAt }] })),
      publicRoom: vi.fn<RoomManager['publicRoom']>(code => code === state.roomCode ? { ok: true, data: { roomCode: code, phase: state.phase, registrationOpen: state.registrationOpen, teams: [{ id: 'team-1', name: 'Santa', freeSeats: 2 }], canCreateTeam: true } } : { ok: false, error: { code: 'ROOM_NOT_FOUND', message: 'Room not found' } }),
      join: vi.fn<RoomManager['join']>((_code, input) => ({ ok: true, data: { playerId: `player-${input.deviceId}`, playerToken: 'player-token-with-at-least-128-bits' } })),
      rejoin: vi.fn<RoomManager['rejoin']>(() => ({ ok: true, data: { playerId: 'player-1', playerToken: 'rotated-player-token-with-enough-bits' } })),
      applyHostCommand: vi.fn<RoomManager['applyHostCommand']>((_code, _sessionId, command) => {
        if (command.type === 'player.remove' && state.players[command.playerId]) state.players[command.playerId]!.removedAt = state.updatedAt;
        return { ok: true };
      }),
      applyPlayerCommand: vi.fn<RoomManager['applyPlayerCommand']>(() => ({ ok: true })),
      exportRoom: vi.fn<RoomManager['exportRoom']>(() => ({ ok: true, data: exportFixture() })),
      getRoom: vi.fn(code => code === state.roomCode ? structuredClone(state) : null),
      setPresence: vi.fn(), project: vi.fn(() => exportFixture().room), subscribe: vi.fn(() => vi.fn()),
    },
    gateway: { attach: vi.fn(), authenticate: vi.fn<Runtime['gateway']['authenticate']>(() => ({ ok: false, error: { code: 'UNAUTHORIZED', message: 'No socket in HTTP double' } })), close: vi.fn() },
    close: vi.fn(),
  };
}
export function testApp() {
  const { directory, config } = testConfig();
  const store = testStore(directory);
  const auth = createHostAuth({ config, store });
  const login = auth.login(config.hostPassword!);
  if (!login.ok || !login.data) throw new Error('Test login failed');
  const token = login.data.hostToken;
  const content = createContentRepository({ config, store });
  const runtime = testRuntime();
  const bots: BotsController = { add: vi.fn(async () => ({ playerIds: ['bot-player'] })), remove: vi.fn(async () => ({ playerIds: [] })), close: vi.fn(async () => {}) };
  const app = createHttpApp({ config, auth, content, runtime, bots });
  return { directory, config, store, auth, content, runtime, bots, app, token, authorization: `Bearer ${token}` };
}

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', 'base64');
export const WEBP = Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64');
