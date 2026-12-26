import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHASES } from '../../../shared/src/index';
import { createFixtureBank } from '../../../shared/src/testing/index';
import type { HostSession, PersistenceStore } from '../contracts/persistence';
import type { RoomState } from '../domain/room-state';
import { FIXTURE_NOW } from '../testing/context';
import { createAllOverFixture, createBiddingFixture, createFinishedFixture, createInvalidatedFixture, createLobbyFixture, ROOM_FIXTURE_FACTORIES } from '../testing/fixtures';
import { createPersistenceStore } from './index';
import { initializeDatabase } from './schema';

const directories: string[] = [];
const stores: PersistenceStore[] = [];
const databases: Database.Database[] = [];

function directory(): string {
  const result = mkdtempSync(path.join(tmpdir(), 'price-persistence-'));
  directories.push(result);
  return result;
}
function openStore(dataDir: string): PersistenceStore {
  const store = createPersistenceStore({ dataDir });
  stores.push(store);
  return store;
}
function inspect(dataDir: string): Database.Database {
  const database = new Database(path.join(dataDir, 'game.sqlite'));
  databases.push(database);
  return database;
}
function freeze(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
}
function snapshot(database: Database.Database, roomCode: string) {
  return {
    room: database.prepare('SELECT * FROM rooms WHERE room_code = ?').get(roomCode),
    bids: database.prepare('SELECT * FROM bids WHERE room_code = ? ORDER BY question_id, attempt, team_id').all(roomCode),
    scores: database.prepare('SELECT * FROM score_events WHERE room_code = ? ORDER BY id').all(roomCode),
    audit: database.prepare('SELECT * FROM audit_log WHERE room_code = ? ORDER BY id').all(roomCode),
  };
}
function withAdjustment(): RoomState {
  const state = createFinishedFixture();
  state.tiebreakResults = [];
  state.scoreRevision++;
  state.teams['team-1']!.totalPoints -= 17;
  state.scoreLedger.push({
    id: 'adjustment', teamId: 'team-1', points: -17, createdAt: FIXTURE_NOW, void: false, voidReason: null,
    source: { kind: 'adjustment', reason: 'Host correction', commandId: 'adjust-command' },
  });
  state.auditLog.push(
    { id: 'audit-note', at: FIXTURE_NOW, actor: { role: 'system' }, action: 'room.restored', detail: 'Room restored', commandId: null, target: { kind: 'room' } },
    { id: 'audit-adjustment', at: FIXTURE_NOW, actor: { role: 'host', sessionId: 'host-session' }, action: 'score.adjust', detail: 'Host correction', commandId: 'adjust-command', target: { kind: 'team', teamId: 'team-1' } },
  );
  state.commandReceipts.push({ actorKey: 'host:host-session', commandId: 'adjust-command', at: FIXTURE_NOW, fingerprint: '{"type":"score.adjust"}', data: null });
  state.players['player-1']!.rejoin = { tokenHash: 'f'.repeat(64), expiresAt: FIXTURE_NOW + 60_000 };
  return state;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const database of databases.splice(0)) if (database.open) database.close();
  for (const store of stores.splice(0)) store.close();
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('room snapshots and export rows', () => {
  it.each(Object.entries(ROOM_FIXTURE_FACTORIES))('durably round-trips the complete %s fixture without mutation', (_name, create) => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const state = create();
    const expected = structuredClone(state);
    freeze(state);
    store.saveRoom(state);
    expect(state).toStrictEqual(expected);
    store.close();
    store.close();
    const reopened = openStore(dataDir);
    expect(reopened.loadRoom(state.roomCode)).toStrictEqual(expected);
    const loaded = reopened.loadRoom(state.roomCode)!;
    loaded.settings.prizes[0].name = 'Changed by caller';
    loaded.players['player-1']!.tokenHash = 'Changed by caller';
    loaded.lineup.rounds[0].questions[0]!.product.specs.push('Changed by caller');
    expect(reopened.loadRoom(state.roomCode)).toStrictEqual(expected);
    expect(reopened.loadNonEndedRooms()).toStrictEqual(state.phase === 'ended' ? [] : [expected]);
    const row = inspect(dataDir).prepare<[string], { state_json: string }>('SELECT state_json FROM rooms WHERE room_code = ?').get(state.roomCode)!;
    expect(JSON.parse(row.state_json)).toStrictEqual(expected);
  });

  it('stores both bid attempts, choice bids, tiebreak bids, adjustments and audit entries once', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const state = withAdjustment();
    store.saveRoom(state);
    store.saveRoom(state);
    const database = inspect(dataDir);
    const rows = snapshot(database, state.roomCode);
    const bids = state.history.flatMap(history => history.attempts.flatMap(attempt => Object.values(attempt.lockedBids)));
    expect(rows.bids).toHaveLength(bids.length);
    expect(rows.scores).toHaveLength(state.scoreLedger.length);
    expect(rows.audit).toHaveLength(2);
    for (const history of state.history) {
      for (const attempt of history.attempts) {
        for (const bid of Object.values(attempt.lockedBids)) {
          const row = database.prepare<[string, string, number, string], { bid_json: string }>(
            'SELECT bid_json FROM bids WHERE room_code = ? AND question_id = ? AND attempt = ? AND team_id = ?',
          ).get(state.roomCode, history.questionId, attempt.number, bid.teamId)!;
          expect(JSON.parse(row.bid_json)).toStrictEqual(bid);
        }
      }
    }
    for (const event of state.scoreLedger) {
      const row = database.prepare<[string, string], { event_json: string; question_id: string | null; points: number; void: number }>(
        'SELECT event_json, question_id, points, void FROM score_events WHERE room_code = ? AND id = ?',
      ).get(state.roomCode, event.id)!;
      expect(JSON.parse(row.event_json)).toStrictEqual(event);
      expect(row).toMatchObject({ question_id: event.source.kind === 'question' ? event.source.questionId : null, points: event.points, void: 0 });
    }
    for (const entry of state.auditLog) {
      const row = database.prepare<[string, string], { entry_json: string; at: number }>('SELECT entry_json, at FROM audit_log WHERE room_code = ? AND id = ?').get(state.roomCode, entry.id)!;
      expect(JSON.parse(row.entry_json)).toStrictEqual(entry);
      expect(row.at).toBe(entry.at);
    }
    store.close();
    expect(openStore(dataDir).loadRoom(state.roomCode)).toStrictEqual(state);
  });

  it('replaces stale bids, voided events and audits, and removes all export rows on reset', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const other = createFinishedFixture(); other.roomCode = 'BBBBBB';
    store.saveRoom(other);
    const database = inspect(dataDir);
    const otherSnapshot = snapshot(database, other.roomCode);
    store.saveRoom(withAdjustment());
    const invalidated = createInvalidatedFixture();
    store.saveRoom(invalidated);
    expect(database.prepare('SELECT points, void FROM score_events WHERE room_code = ? ORDER BY id').all(invalidated.roomCode))
      .toEqual(invalidated.scoreLedger.map(event => ({ points: event.points, void: 1 })));
    expect(snapshot(database, invalidated.roomCode).audit).toHaveLength(1);
    const bidding = createBiddingFixture();
    store.saveRoom(bidding);
    delete bidding.activeQuestion!.currentAttempt.lockedBids['team-1'];
    store.saveRoom(bidding);
    expect(database.prepare('SELECT team_id FROM bids WHERE room_code = ?').all(bidding.roomCode)).toEqual([{ team_id: 'team-2' }]);
    const lobby = createLobbyFixture();
    store.saveRoom(lobby);
    expect(snapshot(database, lobby.roomCode)).toMatchObject({ bids: [], scores: [], audit: [] });
    expect(store.loadRoom(lobby.roomCode)).toStrictEqual(lobby);
    expect(snapshot(database, other.roomCode)).toStrictEqual(otherSnapshot);
  });

  it('preserves both attempts when restarted in the middle of an unscored rebid', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const state = createAllOverFixture();
    const active = state.activeQuestion!;
    active.earlierAttempts = [structuredClone(active.currentAttempt)];
    active.attempt = 2;
    active.currentAttempt = {
      number: 2, openedAt: FIXTURE_NOW, closedAt: null, allOver: false, suggestions: {},
      lockedBids: { 'team-1': { teamId: 'team-1', playerId: 'player-1', value: { kind: 'price', amountCents: 900 }, lockedAt: FIXTURE_NOW } },
    };
    active.stage = 'bidding';
    active.timer = { status: 'running', durationMs: 30_000, deadlineAt: FIXTURE_NOW + 30_000 };
    store.saveRoom(state);
    store.close();
    expect(openStore(dataDir).loadRoom(state.roomCode)).toStrictEqual(state);
    expect(inspect(dataDir).prepare('SELECT attempt, COUNT(*) AS count FROM bids GROUP BY attempt ORDER BY attempt').all())
      .toEqual([{ attempt: 1, count: 2 }, { attempt: 2, count: 1 }]);
  });

  it.each(['bids', 'score_events', 'audit_log'])('rolls back the entire save if the second %s insert fails', table => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const previous = createInvalidatedFixture();
    store.saveRoom(previous);
    const database = inspect(dataDir);
    const before = snapshot(database, previous.roomCode);
    database.exec(`CREATE TRIGGER fail_save AFTER INSERT ON ${table}
      WHEN (SELECT COUNT(*) FROM ${table} WHERE room_code = NEW.room_code) = 2
      BEGIN SELECT RAISE(ABORT, 'injected mid-save failure'); END;`);
    const next = withAdjustment();
    freeze(next);
    expect(() => store.saveRoom(next)).toThrow('injected mid-save failure');
    expect(snapshot(database, previous.roomCode)).toStrictEqual(before);
    store.close();
    const reopened = openStore(dataDir);
    expect(reopened.loadRoom(previous.roomCode)).toStrictEqual(previous);
    database.exec('DROP TRIGGER fail_save');
    reopened.saveRoom(next);
    expect(reopened.loadRoom(next.roomCode)).toStrictEqual(next);
  });

  it('leaves no partial new room when an export insert fails', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const database = inspect(dataDir);
    database.exec("CREATE TRIGGER fail_new AFTER INSERT ON score_events BEGIN SELECT RAISE(ABORT, 'injected failure'); END;");
    const state = createFinishedFixture();
    expect(() => store.saveRoom(state)).toThrow('injected failure');
    expect(snapshot(database, state.roomCode)).toStrictEqual({ room: undefined, bids: [], scores: [], audit: [] });
    expect(store.loadRoom(state.roomCode)).toBeNull();
  });

  it('does not overwrite a good save with malformed or non-JSON state', () => {
    const store = openStore(directory());
    const state = createLobbyFixture();
    store.saveRoom(state);
    const wrongTimestamp = structuredClone(state); wrongTimestamp.lastSavedAt++;
    expect(() => store.saveRoom(wrongTimestamp)).toThrow(/lastSavedAt === updatedAt/);
    const nonJson = { ...state, connection: new Map() };
    const undefinedValue = { ...state, extra: undefined };
    expect(() => store.saveRoom(nonJson)).toThrow(/plain data/);
    expect(() => store.saveRoom(undefinedValue)).toThrow(/not JSON-serialisable/);
    expect(store.loadRoom(state.roomCode)).toStrictEqual(state);
  });

  it('restores every non-ended phase, normalizes lookup codes and returns detached snapshots', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const states = PHASES.map((phase, index) => {
      const state = phase === 'final' || phase === 'ended' ? createFinishedFixture()
        : phase === 'leaderboard' ? createInvalidatedFixture() : phase === 'question' ? createBiddingFixture() : createLobbyFixture();
      state.phase = phase;
      if (phase === 'round_intro') { state.cursor = { roundIndex: 0, questionIndex: 0 }; state.registrationOpen = false; }
      state.roomCode = `ABC23${index + 2}`;
      store.saveRoom(state);
      return state;
    });
    store.close();
    const reopened = openStore(dataDir);
    const expected = states.filter(state => state.phase !== 'ended');
    expect(reopened.loadNonEndedRooms()).toStrictEqual(expected);
    const loaded = reopened.loadNonEndedRooms();
    loaded[0]!.players['player-1']!.name = 'Changed by caller';
    loaded.pop();
    expect(reopened.loadNonEndedRooms()).toStrictEqual(expected);
    expect(reopened.loadRoom(' abc232 ')).toStrictEqual(states[0]);
    expect(reopened.loadRoom('ZZZZZZ')).toBeNull();
    const ended = { ...states[0]!, phase: 'ended' as const };
    reopened.saveRoom(ended);
    expect(reopened.loadNonEndedRooms()).toStrictEqual(expected.slice(1));
  });

  it('saves the largest shipped fixture 100 times in under five seconds', () => {
    const store = openStore(directory());
    const states = Object.values(ROOM_FIXTURE_FACTORIES).map(create => create());
    const largest = states.reduce((a, b) => JSON.stringify(a).length > JSON.stringify(b).length ? a : b);
    freeze(largest);
    store.saveRoom(largest);
    const start = performance.now();
    for (let i = 0; i < 100; i++) store.saveRoom(largest);
    const elapsed = performance.now() - start;
    expect(elapsed, '100 durable room saves').toBeLessThan(5000);
    expect(store.loadRoom(largest.roomCode)).toStrictEqual(largest);
  }, 15_000);
});

describe('corruption isolation', () => {
  it.each([0, 2, 99, '1', null])('rejects unsupported room schema version %j with its room code', version => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const state = createBiddingFixture();
    store.saveRoom(state);
    inspect(dataDir).prepare('UPDATE rooms SET state_json = ? WHERE room_code = ?').run(JSON.stringify({ ...state, schemaVersion: version }), state.roomCode);
    expect(() => store.loadRoom(state.roomCode)).toThrow(`Cannot load room ${state.roomCode}: Unsupported room schema version ${String(version)}`);
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(store.loadNonEndedRooms()).toEqual([]);
    expect(report).toHaveBeenCalledWith(expect.stringContaining(`room ${state.roomCode}: Unsupported room schema version`));
  });

  it('reports corrupt JSON, incomplete structures, invalid accounting and metadata without blocking healthy rooms', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const healthy = createBiddingFixture(); healthy.roomCode = 'ABC239';
    store.saveRoom(healthy);
    const database = inspect(dataDir);
    const corrupt = [
      '{broken', 'null', JSON.stringify({ schemaVersion: 1 }),
      JSON.stringify({ ...createLobbyFixture(), registrationOpen: 'yes' }),
    ];
    for (const [index, json] of corrupt.entries()) {
      const state = createLobbyFixture(); state.roomCode = `ABC23${index + 2}`;
      store.saveRoom(state);
      database.prepare('UPDATE rooms SET state_json = ? WHERE room_code = ?').run(json, state.roomCode);
    }
    const accounting = createLobbyFixture(); accounting.roomCode = 'ABC236';
    store.saveRoom(accounting);
    accounting.teams['team-1']!.totalPoints++;
    database.prepare('UPDATE rooms SET state_json = ? WHERE room_code = ?').run(JSON.stringify(accounting), accounting.roomCode);
    const metadata = createLobbyFixture(); metadata.roomCode = 'ABC237';
    store.saveRoom(metadata);
    database.prepare('UPDATE rooms SET version = version + 1 WHERE room_code = ?').run(metadata.roomCode);
    const missing = createLobbyFixture(); missing.roomCode = 'ABC238';
    store.saveRoom(missing);
    const partial: Partial<RoomState['players'][string]> = missing.players['player-1']!;
    delete partial.isBot;
    database.prepare('UPDATE rooms SET state_json = ? WHERE room_code = ?').run(JSON.stringify(missing), missing.roomCode);
    store.close();
    const reopened = openStore(dataDir);
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(reopened.loadNonEndedRooms()).toStrictEqual([healthy]);
    expect(report).toHaveBeenCalledTimes(7);
    for (let i = 2; i <= 8; i++) {
      expect(report).toHaveBeenCalledWith(expect.stringContaining(`Cannot load room ABC23${i}:`));
      expect(() => reopened.loadRoom(`ABC23${i}`)).toThrow(`Cannot load room ABC23${i}:`);
    }
    expect(reopened.loadRoom(healthy.roomCode)).toStrictEqual(healthy);
  });
});

describe('bank, sessions and config', () => {
  it('returns detached shipped/override banks and persists reset across reopen', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const shipped = createFixtureBank();
    const fallback = store.loadBank(shipped);
    expect(fallback).toStrictEqual(shipped);
    fallback.products[0]!.specs.push('Caller mutation');
    expect(store.loadBank(shipped)).toStrictEqual(shipped);
    const override = createFixtureBank(); override.products[0]!.name = 'Host edited product';
    const expected = structuredClone(override);
    store.saveBank(override);
    override.products[0]!.priceCents++;
    store.close();
    const reopened = openStore(dataDir);
    expect(reopened.loadBank(shipped)).toStrictEqual(expected);
    reopened.loadBank(shipped).products[0]!.specs.push('Another mutation');
    expect(reopened.loadBank(shipped)).toStrictEqual(expected);
    const replacement = createFixtureBank(); replacement.generatedOn = '2026-01-02';
    freeze(replacement);
    reopened.saveBank(replacement);
    expect(reopened.loadBank(shipped)).toStrictEqual(replacement);
    reopened.resetBank(); reopened.resetBank(); reopened.close();
    expect(openStore(dataDir).loadBank(shipped)).toStrictEqual(shipped);
  });

  it('persists detached sessions, rotates by id and deletes idempotently; expiration belongs to auth', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    const session: HostSession = { id: 'host-1', tokenHash: 'a'.repeat(64), createdAt: FIXTURE_NOW, expiresAt: null };
    const expected = structuredClone(session);
    store.saveHostSession(session);
    session.tokenHash = 'Changed by caller';
    store.close();
    const reopened = openStore(dataDir);
    expect(reopened.findHostSession(expected.tokenHash)).toStrictEqual(expected);
    reopened.findHostSession(expected.tokenHash)!.id = 'Changed by caller';
    expect(reopened.findHostSession(expected.tokenHash)).toStrictEqual(expected);
    const rotated = { ...expected, tokenHash: 'b'.repeat(64), expiresAt: 0 };
    freeze(rotated);
    reopened.saveHostSession(rotated);
    expect(reopened.findHostSession(expected.tokenHash)).toBeNull();
    expect(reopened.findHostSession(rotated.tokenHash)).toStrictEqual(rotated);
    expect(() => reopened.saveHostSession({ ...rotated, id: 'another-host' })).toThrow(/UNIQUE/);
    expect(reopened.findHostSession(rotated.tokenHash)).toStrictEqual(rotated);
    reopened.close();
    const again = openStore(dataDir);
    expect(again.findHostSession(rotated.tokenHash)).toStrictEqual(rotated);
    again.deleteHostSession(rotated.id); again.deleteHostSession(rotated.id); again.close();
    expect(openStore(dataDir).findHostSession(rotated.tokenHash)).toBeNull();
  });

  it('persists config upserts and empty strings without interpreting keys or values as SQL', () => {
    const dataDir = directory();
    const store = openStore(dataDir);
    expect(store.getConfig('missing')).toBeNull();
    const key = "'; DROP TABLE rooms; --";
    store.setConfig(key, 'First'); store.setConfig(key, '🎄\nSecond');
    store.setConfig('empty', ''); store.setConfig('', 'Empty key');
    store.close();
    const reopened = openStore(dataDir);
    expect(reopened.getConfig(key)).toBe('🎄\nSecond');
    expect(reopened.getConfig('empty')).toBe('');
    expect(reopened.getConfig('')).toBe('Empty key');
    reopened.saveRoom(createLobbyFixture());
  });

  it('keeps two directories entirely isolated', () => {
    const firstDir = directory(); const secondDir = directory();
    const first = openStore(firstDir); const second = openStore(secondDir);
    const lobby = createLobbyFixture(); const bidding = createBiddingFixture();
    first.saveRoom(lobby); second.saveRoom(bidding);
    first.setConfig('setting', 'first'); second.setConfig('setting', 'second');
    const bank = createFixtureBank(); bank.products[0]!.name = 'First directory'; first.saveBank(bank);
    const session = { id: 'host', tokenHash: 'a'.repeat(64), createdAt: FIXTURE_NOW, expiresAt: null };
    first.saveHostSession(session);
    first.close(); second.close();
    const one = openStore(firstDir); const two = openStore(secondDir);
    expect(one.loadRoom(lobby.roomCode)).toStrictEqual(lobby);
    expect(two.loadRoom(lobby.roomCode)).toStrictEqual(bidding);
    expect(one.getConfig('setting')).toBe('first'); expect(two.getConfig('setting')).toBe('second');
    expect(one.loadBank(createFixtureBank())).toStrictEqual(bank);
    expect(two.loadBank(createFixtureBank())).toStrictEqual(createFixtureBank());
    expect(one.findHostSession(session.tokenHash)).toStrictEqual(session);
    expect(two.findHostSession(session.tokenHash)).toBeNull();
  });
});

describe('database initialization', () => {
  it('creates missing directories and configures WAL with durable commits and full filesystem sync', () => {
    const dataDir = path.join(directory(), 'nested', 'party');
    const database = initializeDatabase(dataDir); databases.push(database);
    expect(existsSync(path.join(dataDir, 'game.sqlite'))).toBe(true);
    for (const [pragma, value] of Object.entries({ journal_mode: 'wal', synchronous: 2, fullfsync: 1, checkpoint_fullfsync: 1, foreign_keys: 1, busy_timeout: 5000, user_version: 1 })) {
      expect(database.pragma(pragma, { simple: true }), pragma).toBe(value);
    }
    database.close();
    const reopened = initializeDatabase(dataDir); databases.push(reopened);
    expect(reopened.pragma('synchronous', { simple: true })).toBe(2);
    expect(reopened.pragma('integrity_check', { simple: true })).toBe('ok');
  });

  it('opens a version-1 bootstrap database from an earlier run without replacing its rows', () => {
    const dataDir = directory();
    const database = initializeDatabase(dataDir); databases.push(database);
    const state = createLobbyFixture();
    database.prepare('INSERT INTO rooms (room_code, phase, version, updated_at, state_json) VALUES (?, ?, ?, ?, ?)')
      .run(state.roomCode, state.phase, state.version, state.updatedAt, JSON.stringify(state));
    database.prepare('INSERT INTO config (key, value) VALUES (?, ?)').run('existing', 'kept');
    database.close();
    const store = openStore(dataDir);
    expect(store.loadRoom(state.roomCode)).toStrictEqual(state);
    expect(store.getConfig('existing')).toBe('kept');
    store.saveRoom(createBiddingFixture());
  });

  it('refuses a future database schema without downgrading its version', () => {
    const dataDir = directory();
    const database = initializeDatabase(dataDir); databases.push(database);
    database.pragma('user_version = 99'); database.close();
    expect(() => createPersistenceStore({ dataDir })).toThrow('Unsupported database schema version 99');
    expect(inspect(dataDir).pragma('user_version', { simple: true })).toBe(99);
  });
});
