import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PersistenceStore } from '../contracts/persistence';

export const REJOIN_LIFETIME_MS = 15 * 60 * 1000;
const REJOIN_KEY = 'runtime.rejoinHmacKey.v1';

export function newToken(): string { return randomBytes(32).toString('base64url'); }
export function hashToken(token: string): string { return createHash('sha256').update(token).digest('hex'); }
export function matchesHash(hash: string, expected: string): boolean {
  const left = Buffer.from(hash, 'hex');
  const right = Buffer.from(expected, 'hex');
  return left.length === 32 && right.length === 32 && timingSafeEqual(left, right);
}

/** Persist before issuing any link. Raw links are reconstructed, never cached or saved. */
export function rejoinToken(store: PersistenceStore, roomCode: string, sessionId: string, commandId: string): string {
  let key = store.getConfig(REJOIN_KEY);
  if (key === null) {
    key = randomBytes(32).toString('hex');
    store.setConfig(REJOIN_KEY, key);
  }
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid persisted rejoin key');
  return createHmac('sha256', Buffer.from(key, 'hex'))
    .update(JSON.stringify([roomCode, sessionId, commandId])).digest('base64url');
}
