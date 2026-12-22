import { normaliseRoomCode, validateBank } from '../../../shared/src/index';
import type { QuestionBank } from '../../../shared/src/index';
import type { HostSession, PersistenceOptions, PersistenceStore } from '../contracts/persistence';
import type { AttemptState, RoomState } from '../domain/room-state';
import { validateRoom } from './room-validation';
import { initializeDatabase } from './schema';

interface RoomRow { room_code: string; phase: string; version: number; updated_at: number; state_json: string }

function readRoom(row: RoomRow): RoomState {
  try {
    const state: unknown = JSON.parse(row.state_json);
    validateRoom(state);
    if (state.roomCode !== row.room_code || state.phase !== row.phase || state.version !== row.version || state.updatedAt !== row.updated_at) {
      throw new Error('Room metadata disagrees with its saved JSON');
    }
    return state;
  } catch (cause) {
    throw new Error(`Cannot load room ${row.room_code}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}

export function createPersistenceStore(options: PersistenceOptions): PersistenceStore {
  const database = initializeDatabase(options.dataDir);
  try {
    const writeRoom = database.prepare(`
      INSERT INTO rooms (room_code, phase, version, updated_at, state_json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(room_code) DO UPDATE SET phase=excluded.phase, version=excluded.version,
        updated_at=excluded.updated_at, state_json=excluded.state_json
    `);
    const selectRoom = database.prepare<[string], RoomRow>('SELECT * FROM rooms WHERE room_code = ?');
    const selectLiveRooms = database.prepare<[], RoomRow>("SELECT * FROM rooms WHERE phase != 'ended' ORDER BY room_code");
    const clearBids = database.prepare('DELETE FROM bids WHERE room_code = ?');
    const clearScores = database.prepare('DELETE FROM score_events WHERE room_code = ?');
    const clearAudit = database.prepare('DELETE FROM audit_log WHERE room_code = ?');
    const insertBid = database.prepare('INSERT INTO bids (room_code, question_id, attempt, team_id, bid_json) VALUES (?, ?, ?, ?, ?)');
    const insertScore = database.prepare('INSERT INTO score_events (room_code, id, team_id, question_id, points, void, event_json) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const insertAudit = database.prepare('INSERT INTO audit_log (room_code, id, at, entry_json) VALUES (?, ?, ?, ?)');

    const replaceRoom = database.transaction((state: Readonly<RoomState>, json: string) => {
      writeRoom.run(state.roomCode, state.phase, state.version, state.updatedAt, json);
      clearBids.run(state.roomCode);
      clearScores.run(state.roomCode);
      clearAudit.run(state.roomCode);
      const questions = new Map<string, readonly AttemptState[]>(state.history.map(history => [history.questionId, history.attempts]));
      // Results appear in both history and activeQuestion. The active snapshot
      // replaces that question's attempts, including bids removed by an unlock.
      if (state.activeQuestion) {
        const active = state.activeQuestion;
        questions.set(active.questionId, [...active.earlierAttempts, active.currentAttempt]);
      }
      for (const [questionId, attempts] of questions) {
        for (const attempt of attempts) {
          for (const bid of Object.values(attempt.lockedBids)) {
            insertBid.run(state.roomCode, questionId, attempt.number, bid.teamId, JSON.stringify(bid));
          }
        }
      }
      for (const event of state.scoreLedger) {
        insertScore.run(state.roomCode, event.id, event.teamId, event.source.kind === 'question' ? event.source.questionId : null,
          event.points, Number(event.void), JSON.stringify(event));
      }
      for (const entry of state.auditLog) insertAudit.run(state.roomCode, entry.id, entry.at, JSON.stringify(entry));
    });
    const selectBank = database.prepare<[], { bank_json: string }>('SELECT bank_json FROM question_bank WHERE id = 1');
    const writeBank = database.prepare('INSERT INTO question_bank (id, bank_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET bank_json=excluded.bank_json');
    const clearBank = database.prepare('DELETE FROM question_bank WHERE id = 1');
    const writeSession = database.prepare(`
      INSERT INTO host_sessions (id, token_hash, created_at, expires_at) VALUES (@id, @tokenHash, @createdAt, @expiresAt)
      ON CONFLICT(id) DO UPDATE SET token_hash=excluded.token_hash, created_at=excluded.created_at, expires_at=excluded.expires_at
    `);
    const selectSession = database.prepare<[string], HostSession>(
      'SELECT id, token_hash AS tokenHash, created_at AS createdAt, expires_at AS expiresAt FROM host_sessions WHERE token_hash = ?',
    );
    const clearSession = database.prepare('DELETE FROM host_sessions WHERE id = ?');
    const selectConfig = database.prepare<[string], { value: string }>('SELECT value FROM config WHERE key = ?');
    const writeConfig = database.prepare('INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');

    return {
      saveRoom(state) {
        validateRoom(state);
        replaceRoom.immediate(state, JSON.stringify(state));
      },
      loadRoom(roomCode) {
        const row = selectRoom.get(normaliseRoomCode(roomCode));
        return row ? readRoom(row) : null;
      },
      loadNonEndedRooms() {
        const rooms: RoomState[] = [];
        for (const row of selectLiveRooms.all()) {
          try { rooms.push(readRoom(row)); }
          catch (error) { console.error(`[persistence] ${error instanceof Error ? error.message : String(error)}`); }
        }
        return rooms;
      },
      loadBank(shipped) {
        const row = selectBank.get();
        if (!row) return structuredClone(shipped);
        const bank: unknown = JSON.parse(row.bank_json);
        const result = validateBank(bank);
        if (!result.ok) throw new Error(`Cannot load question bank: ${result.issues.map(issue => `${issue.path}: ${issue.message}`).join('; ')}`);
        return bank as QuestionBank;
      },
      saveBank(bank) { writeBank.run(JSON.stringify(bank)); },
      resetBank() { clearBank.run(); },
      saveHostSession(session) { writeSession.run(session); },
      findHostSession(tokenHash) { return selectSession.get(tokenHash) ?? null; },
      deleteHostSession(id) { clearSession.run(id); },
      getConfig(key) { return selectConfig.get(key)?.value ?? null; },
      setConfig(key, value) { writeConfig.run(key, value); },
      close() { if (database.open) database.close(); },
    };
  } catch (error) { database.close(); throw error; }
}
