import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

/** Also used by the frozen db-init entry point. Version 1 is the foundation schema. */
export function initializeDatabase(dataDir: string): Database.Database {
  mkdirSync(dataDir, { recursive: true });
  const database = new Database(path.join(dataDir, 'game.sqlite'));
  try {
    const version = database.pragma('user_version', { simple: true });
    if (version !== 0 && version !== 1) {
      throw new Error(`Unsupported database schema version ${String(version)}; this build supports version 1`);
    }
    database.pragma('journal_mode = WAL');
    // FULL syncs each committed WAL transaction, not just periodic checkpoints.
    database.pragma('synchronous = FULL');
    // On macOS ask the OS to flush drive caches as well (no-op on other platforms).
    database.pragma('fullfsync = ON');
    database.pragma('checkpoint_fullfsync = ON');
    database.pragma('foreign_keys = ON');
    database.pragma('busy_timeout = 5000');
    database.transaction(() => database.exec(`
      CREATE TABLE IF NOT EXISTS rooms (
        room_code TEXT PRIMARY KEY, phase TEXT NOT NULL, version INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, state_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS question_bank (id INTEGER PRIMARY KEY CHECK(id = 1), bank_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS host_sessions (
        id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS bids (
        room_code TEXT NOT NULL REFERENCES rooms(room_code) ON DELETE CASCADE,
        question_id TEXT NOT NULL, attempt INTEGER NOT NULL, team_id TEXT NOT NULL, bid_json TEXT NOT NULL,
        PRIMARY KEY(room_code, question_id, attempt, team_id)
      );
      CREATE TABLE IF NOT EXISTS score_events (
        room_code TEXT NOT NULL REFERENCES rooms(room_code) ON DELETE CASCADE,
        id TEXT NOT NULL, team_id TEXT NOT NULL, question_id TEXT, points INTEGER NOT NULL,
        void INTEGER NOT NULL, event_json TEXT NOT NULL, PRIMARY KEY(room_code, id)
      );
      CREATE TABLE IF NOT EXISTS audit_log (
        room_code TEXT NOT NULL REFERENCES rooms(room_code) ON DELETE CASCADE,
        id TEXT NOT NULL, at INTEGER NOT NULL, entry_json TEXT NOT NULL, PRIMARY KEY(room_code, id)
      );
      PRAGMA user_version = 1;
    `))();
    return database;
  } catch (error) { database.close(); throw error; }
}
