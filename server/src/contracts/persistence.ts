import type { QuestionBank } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';

export interface HostSession { id: string; tokenHash: string; createdAt: number; expiresAt: number | null }
export interface PersistenceOptions { dataDir: string }
/** Synchronous durability boundary. saveRoom atomically replaces room JSON and queryable bids, score events and audit rows. */
export interface PersistenceStore {
  /** Persist the engine's lastSavedAt unchanged (equal to updatedAt, stamped at context.now on creation/every changed transition). Runtime calls this synchronously after each change; neither runtime nor this store stamps or mutates state. */
  saveRoom(state: Readonly<RoomState>): void;
  loadRoom(roomCode: string): RoomState | null;
  loadNonEndedRooms(): RoomState[];
  /** Returns the host-edited bank, or the supplied shipped bank when no override exists. Always returns a detached copy. */
  loadBank(shipped: QuestionBank): QuestionBank;
  saveBank(bank: QuestionBank): void;
  resetBank(): void;
  saveHostSession(session: HostSession): void;
  findHostSession(tokenHash: string): HostSession | null;
  deleteHostSession(id: string): void;
  getConfig(key: string): string | null;
  setConfig(key: string, value: string): void;
  close(): void;
}
export type PersistenceFactory = (options: PersistenceOptions) => PersistenceStore;
