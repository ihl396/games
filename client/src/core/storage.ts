import { normaliseRoomCode } from '../../../shared/src/identity';
import { secretTokenSchema } from '../../../shared/src/protocol';
import type { JoinResponse } from '../../../shared/src/rest';

export const STORAGE_WARNING = 'This browser cannot save your session. Keep this tab open to stay joined.';
export function createClientId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
export interface CredentialStoreOptions { storage?: Storage | null; createId?: () => string }
/** Memory is also a shadow of successful reads, so a later quota/security failure loses no loaded session. */
export class CredentialStore {
  private memory = new Map<string, string>();
  private storage: Storage | null;
  private listeners = new Set<() => void>();
  private revision = 0;
  private readonly createId: () => string;
  warning: string | null = null;
  constructor(options: CredentialStoreOptions = {}) {
    this.createId = options.createId ?? createClientId;
    try {
      this.storage = options.storage === undefined ? window.localStorage : options.storage;
      if (!this.storage) this.warning = STORAGE_WARNING;
      else {
        const probe = 'christmas-party:storage-check';
        this.storage.setItem(probe, '1'); this.storage.removeItem(probe);
      }
    } catch { this.storage = null; this.warning = STORAGE_WARNING; }
  }
  private key(room: string, kind: string) { return `christmas-party:${normaliseRoomCode(room)}:${kind}`; }
  private fail() { this.storage = null; this.warning = STORAGE_WARNING; this.changed(); }
  private changed() { this.revision++; this.listeners.forEach(listener => listener()); }
  private read(key: string): string | null {
    try {
      if (this.storage) {
        const value = this.storage.getItem(key);
        if (value === null) this.memory.delete(key); else this.memory.set(key, value);
      }
    } catch { this.fail(); }
    return this.memory.get(key) ?? null;
  }
  private write(key: string, value: string | null) {
    if (value === null) this.memory.delete(key); else this.memory.set(key, value);
    try { if (value === null) this.storage?.removeItem(key); else this.storage?.setItem(key, value); }
    catch { this.fail(); }
    this.changed();
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getRevision = () => this.revision;
  getDeviceId(room: string): string {
    const key = this.key(room, 'device');
    const existing = this.read(key);
    if (existing) return existing;
    const id = this.createId(); this.write(key, id); return id;
  }
  getPlayer(room: string): JoinResponse | null {
    const value = this.read(this.key(room, 'player'));
    if (!value) return null;
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && 'playerId' in parsed && typeof parsed.playerId === 'string' && 'playerToken' in parsed && secretTokenSchema.safeParse(parsed.playerToken).success) return parsed as JoinResponse;
    } catch { /* Corrupt browser data is equivalent to a missing credential. */ }
    this.clearPlayer(room); return null;
  }
  setPlayer(room: string, session: JoinResponse) { this.write(this.key(room, 'player'), JSON.stringify(session)); }
  clearPlayer(room: string) { this.write(this.key(room, 'player'), null); }
  rejectPlayerToken(token: string, room: string) { if (this.getPlayer(room)?.playerToken === token) this.clearPlayer(room); }
  getHostToken(room?: string): string | null {
    const key = this.key(room ?? 'HOST', 'host');
    const token = this.read(key);
    if (token && !secretTokenSchema.safeParse(token).success) { this.write(key, null); return null; }
    return token;
  }
  setHostToken(token: string, room?: string) { this.write(this.key(room ?? 'HOST', 'host'), token); }
  clearHostToken(room?: string) { this.write(this.key(room ?? 'HOST', 'host'), null); }
  /** Clear every cached copy of a rejected host credential, including room-independent REST login. */
  rejectHostToken(token: string, room: string) {
    if (this.getHostToken(room) === token) this.clearHostToken(room);
    if (this.getHostToken() === token) this.clearHostToken();
    const keys = [...this.memory.keys()];
    try { if (this.storage) for (let i = 0; i < this.storage.length; i++) { const key = this.storage.key(i); if (key) keys.push(key); } }
    catch { this.fail(); }
    for (const key of new Set(keys)) if (key.startsWith('christmas-party:') && key.endsWith(':host') && this.read(key) === token) this.write(key, null);
  }
}
export function createCredentialStore(options?: CredentialStoreOptions) { return new CredentialStore(options); }
export const credentials = createCredentialStore();
