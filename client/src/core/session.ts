import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Ack, AppError, HostCommand, HostCommandData, PlayerCommand } from '../../../shared/src/commands';
import { hostCommandSchema, playerCommandSchema } from '../../../shared/src/commands';
import type { ClientToServerEvents, HandshakeAuth, Notice, ServerToClientEvents } from '../../../shared/src/protocol';
import type { DisplayView, HostView, PlayerView, RoomView } from '../../../shared/src/views';
import { normaliseRoomCode } from '../../../shared/src/identity';
import { parseRejoinToken } from '../../../shared/src/rest';
import { ServerClock } from './clock';
import { credentials, createClientId, type CredentialStore } from './storage';
import { createRestClient, readAppError, type RestClient } from './rest';

type WithoutId<T> = T extends unknown ? Omit<T, 'commandId'> : never;
export type HostCommandInput = WithoutId<HostCommand>;
export type PlayerCommandInput = WithoutId<PlayerCommand>;
export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'refused';
type Role = HandshakeAuth['role'];
type Views = { host: HostView; display: DisplayView; player: PlayerView };
type Commands = { host: HostCommandInput; player: PlayerCommandInput; display: never };
type Data = { host: HostCommandData; player: undefined; display: never };
export interface SessionSnapshot<R extends Role> { status: ConnectionStatus; reason: AppError | null; view: Views[R] | null; connectionEpoch: number; pendingCount: number }
export interface SessionEvents extends ServerToClientEvents { connect: () => void; disconnect: (reason: string) => void; connect_error: (error: Error & { data?: unknown }) => void }
export interface SessionSocket {
  readonly connected: boolean;
  on<E extends keyof SessionEvents>(event: E, listener: SessionEvents[E]): void;
  off<E extends keyof SessionEvents>(event: E, listener: SessionEvents[E]): void;
  emit<E extends keyof ClientToServerEvents>(event: E, ...args: Parameters<ClientToServerEvents[E]>): void;
  connect(): void;
  disconnect(): void;
}
export type SocketFactory = (auth: HandshakeAuth) => SessionSocket;
const defaultSocketFactory: SocketFactory = auth => {
  const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({ auth, autoConnect: false, reconnection: false, forceNew: true, timeout: 10_000 });
  // Socket.IO uses conditional reserved-event generics; the exposed events have identical payloads.
  return socket as unknown as SessionSocket;
};
export interface SessionOptions {
  socketFactory?: SocketFactory;
  credentials?: CredentialStore;
  createId?: () => string;
  now?: () => number;
  random?: () => number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  acknowledgementTimeoutMs?: number;
}
interface Pending { command: HostCommand | PlayerCommand; resolve: (ack: Ack<HostCommandData>) => void; timer: ReturnType<typeof setTimeout> | null; sentEpoch: number }
export class RoleSession<R extends Role> {
  readonly clock: ServerClock;
  private socket: SessionSocket | null = null;
  private listeners = new Set<() => void>();
  private noticeListeners = new Set<(notice: Notice) => void>();
  private pending = new Map<string, Pending>();
  private snapshot: SessionSnapshot<R>;
  private active = false;
  private attempts = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private syncInterval: ReturnType<typeof setInterval> | null = null;
  private now: () => number;
  private cleanupSocket: (() => void) | null = null;
  private auth: HandshakeAuth | null;
  constructor(readonly role: R, auth: Extract<HandshakeAuth, { role: R }> | null, private readonly options: SessionOptions = {}) {
    this.auth = auth ? { ...auth, roomCode: normaliseRoomCode(auth.roomCode) } : null;
    this.now = options.now ?? Date.now;
    this.clock = new ServerClock(this.now);
    this.snapshot = { status: auth ? 'connecting' : 'refused', reason: auth ? null : { code: 'UNAUTHORIZED', message: role === 'player' ? 'Join this room to play.' : 'Please sign in as host.' }, view: null, connectionEpoch: 0, pendingCount: 0 };
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  subscribeNotices = (listener: (notice: Notice) => void) => { this.noticeListeners.add(listener); return () => { this.noticeListeners.delete(listener); }; };
  private update(patch: Partial<SessionSnapshot<R>>) { this.snapshot = { ...this.snapshot, ...patch }; this.listeners.forEach(listener => listener()); }
  start = () => {
    if (this.active || !this.auth) return;
    this.active = true;
    window.addEventListener('online', this.wake);
    window.addEventListener('offline', this.offline);
    window.addEventListener('pageshow', this.wake);
    document.addEventListener('visibilitychange', this.visible);
    this.connect();
  };
  private offline = () => { if (this.active && this.snapshot.status !== 'refused') this.scheduleReconnect(); };
  private visible = () => { if (document.visibilityState === 'visible') this.wake(); };
  private wake = () => {
    if (!this.active || this.snapshot.status === 'refused') return;
    // A sleeping phone can retain a socket that looks connected until its heartbeat times out.
    // Re-handshaking obtains a fresh snapshot before enabling any controls.
    this.connect();
  };
  private teardownSocket() {
    if (this.retry) clearTimeout(this.retry); this.retry = null;
    if (this.watchdog) clearTimeout(this.watchdog); this.watchdog = null;
    if (this.syncInterval) clearInterval(this.syncInterval); this.syncInterval = null;
    this.cleanupSocket?.(); this.cleanupSocket = null;
    const old = this.socket; this.socket = null; old?.disconnect();
    this.pending.forEach(pending => { if (pending.timer) clearTimeout(pending.timer); pending.timer = null; });
  }
  private connect() {
    if (!this.active || !this.auth) return;
    const auth = this.auth;
    this.teardownSocket();
    this.update({ status: this.snapshot.connectionEpoch ? 'reconnecting' : 'connecting', reason: null });
    const socket = (this.options.socketFactory ?? defaultSocketFactory)(auth);
    this.socket = socket;
    const current = () => this.active && this.socket === socket;
    const sync = () => {
      if (!socket.connected || !current()) return;
      const sent = this.now();
      socket.emit('time:sync', serverNow => { if (current()) this.clock.observeSync(serverNow, sent, this.now()); });
    };
    const connected = () => {
      if (!current()) return;
      this.update({ connectionEpoch: this.snapshot.connectionEpoch + 1 });
      sync();
      this.syncInterval = setInterval(sync, 15_000);
    };
    const state = (view: RoomView) => {
      if (!current() || view.role !== this.role || normaliseRoomCode(view.roomCode) !== this.auth?.roomCode) return;
      if (this.snapshot.view && view.version < this.snapshot.view.version) return;
      this.clock.observeSnapshot(view.serverNow, this.now());
      if (this.watchdog) clearTimeout(this.watchdog); this.watchdog = null;
      this.attempts = 0;
      this.update({ view: view as Views[R], status: 'live', reason: null });
      this.pending.forEach(pending => this.transmit(pending));
    };
    const notice = (value: Notice) => { if (current() && this.snapshot.status === 'live') this.noticeListeners.forEach(listener => listener(value)); };
    const disconnected = () => { if (current()) this.scheduleReconnect(); };
    const failed = (error: Error & { data?: unknown }) => {
      if (!current()) return;
      const reason = readAppError(error.data) ?? readAppError(error);
      if (reason && ['UNAUTHORIZED', 'FORBIDDEN', 'ROOM_NOT_FOUND', 'NOT_FOUND', 'BAD_REQUEST'].includes(reason.code)) this.refuse(reason, auth);
      else this.scheduleReconnect();
    };
    socket.on('connect', connected); socket.on('state', state); socket.on('notice', notice); socket.on('disconnect', disconnected); socket.on('connect_error', failed);
    this.cleanupSocket = () => { socket.off('connect', connected); socket.off('state', state); socket.off('notice', notice); socket.off('disconnect', disconnected); socket.off('connect_error', failed); };
    this.watchdog = setTimeout(() => { if (current()) this.scheduleReconnect(); }, 12_000);
    socket.connect();
  }
  private scheduleReconnect() {
    if (!this.active) return;
    this.teardownSocket();
    this.update({ status: 'reconnecting' });
    const ceiling = Math.min(this.options.retryMaxMs ?? 15_000, (this.options.retryBaseMs ?? 500) * 2 ** Math.min(this.attempts++, 10));
    const delay = ceiling * (0.75 + (this.options.random ?? Math.random)() * 0.25);
    this.retry = setTimeout(() => this.connect(), delay);
  }
  private refuse(reason: AppError, auth: HandshakeAuth | null) {
    if (auth !== this.auth) return;
    const store = this.options.credentials ?? credentials;
    const credentialRefused = reason.code === 'UNAUTHORIZED' || reason.code === 'FORBIDDEN';
    let replacement: HandshakeAuth | null = null;
    if (credentialRefused && auth?.role === 'player') {
      const token = store.getPlayer(auth.roomCode)?.playerToken;
      if (token && token !== auth.playerToken) replacement = { ...auth, playerToken: token };
    }
    if (credentialRefused && auth?.role === 'host') {
      const roomToken = store.getHostToken(auth.roomCode);
      const token = roomToken && roomToken !== auth.hostToken ? roomToken : store.getHostToken();
      if (token && token !== auth.hostToken) replacement = { ...auth, hostToken: token };
    }
    if (replacement) this.auth = replacement;
    else {
      this.teardownSocket();
      this.update({ status: 'refused', reason, view: null });
      this.finishPending(reason);
    }
    if (credentialRefused) {
      if (auth?.role === 'player') store.rejectPlayerToken(auth.playerToken, auth.roomCode);
      if (auth?.role === 'host') store.rejectHostToken(auth.hostToken, auth.roomCode);
    }
    if (replacement) this.connect();
  }
  send = (input: Commands[R]): Promise<Ack<Data[R]>> => {
    if (!this.active || !this.auth || this.snapshot.status === 'refused') return Promise.resolve({ ok: false, error: this.snapshot.reason ?? { code: 'INVALID_STATE', message: 'This session is closed.' } });
    const commandId = (this.options.createId ?? createClientId)();
    if (this.pending.has(commandId)) return Promise.resolve({ ok: false, error: { code: 'CONFLICT', message: 'The generated command ID is already pending.' } });
    const parsed = (this.role === 'host' ? hostCommandSchema : playerCommandSchema).safeParse({ ...input, commandId });
    if (!parsed.success) return Promise.resolve({ ok: false, error: { code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message ?? 'Invalid command.' } });
    // Capture an owned payload; callers cannot change a queued command before its retry.
    const command = parsed.data;
    return new Promise<Ack<HostCommandData>>(resolve => {
      const pending: Pending = { command, resolve, timer: null, sentEpoch: -1 };
      this.pending.set(commandId, pending); this.update({ pendingCount: this.pending.size }); this.transmit(pending);
    }) as Promise<Ack<Data[R]>>;
  };
  private transmit(pending: Pending) {
    if (!this.socket?.connected || this.snapshot.status !== 'live' || pending.sentEpoch === this.snapshot.connectionEpoch) return;
    pending.sentEpoch = this.snapshot.connectionEpoch;
    const auth = this.auth;
    const ack = (value: Ack<HostCommandData>) => {
      if (!this.pending.has(pending.command.commandId)) return;
      if (!value.ok && value.error.code === 'UNAUTHORIZED' && auth !== this.auth) return;
      if (pending.timer) clearTimeout(pending.timer);
      this.pending.delete(pending.command.commandId); this.update({ pendingCount: this.pending.size }); pending.resolve(value);
      if (!value.ok && value.error.code === 'UNAUTHORIZED') this.refuse(value.error, auth);
    };
    pending.timer = setTimeout(() => { if (this.pending.has(pending.command.commandId)) this.scheduleReconnect(); }, this.options.acknowledgementTimeoutMs ?? 10_000);
    if (this.role === 'host') this.socket.emit('host:command', pending.command as HostCommand, ack);
    else this.socket.emit('player:command', pending.command as PlayerCommand, value => ack(value.ok ? { ok: true } : value));
  }
  private finishPending(error: AppError) { this.pending.forEach(pending => pending.resolve({ ok: false, error })); this.pending.clear(); this.update({ pendingCount: 0 }); }
  stop = () => {
    this.active = false; this.teardownSocket();
    window.removeEventListener('online', this.wake); window.removeEventListener('offline', this.offline); window.removeEventListener('pageshow', this.wake); document.removeEventListener('visibilitychange', this.visible);
    this.finishPending({ code: 'INVALID_STATE', message: 'Session closed before acknowledgement. The command may already have been applied.' });
  };
}
export function createSession<R extends Role>(role: R, auth: Extract<HandshakeAuth, { role: R }> | null, options?: SessionOptions) { return new RoleSession(role, auth, options); }
export interface SessionHookOptions extends SessionOptions { rest?: RestClient }
function useRoleSession<R extends Role>(role: R, roomCode: string, options: SessionHookOptions) {
  const room = normaliseRoomCode(roomCode);
  const store = options.credentials ?? credentials;
  useSyncExternalStore(store.subscribe, store.getRevision, store.getRevision);
  const token = role === 'host' ? store.getHostToken(room) ?? store.getHostToken() : role === 'player' ? store.getPlayer(room)?.playerToken : undefined;
  const { socketFactory, createId, now, random, retryBaseMs, retryMaxMs, acknowledgementTimeoutMs } = options;
  const session = useMemo(() => {
    const auth: HandshakeAuth | null = role === 'display' ? { role, roomCode: room } : token ? role === 'host' ? { role, roomCode: room, hostToken: token } : { role: 'player', roomCode: room, playerToken: token } : null;
    const config: SessionOptions = { credentials: store, ...(socketFactory && { socketFactory }), ...(createId && { createId }), ...(now && { now }), ...(random && { random }), ...(retryBaseMs !== undefined && { retryBaseMs }), ...(retryMaxMs !== undefined && { retryMaxMs }), ...(acknowledgementTimeoutMs !== undefined && { acknowledgementTimeoutMs }) };
    return createSession(role, auth as Extract<HandshakeAuth, { role: R }> | null, config);
  }, [role, room, token, store, socketFactory, createId, now, random, retryBaseMs, retryMaxMs, acknowledgementTimeoutMs]);
  useEffect(() => { if (role === 'host' && token) store.setHostToken(token, room); session.start(); return session.stop; }, [session, role, room, store, token]);
  const previous = useRef<{ room: string; session: RoleSession<R>; token: string | null | undefined; refusal: AppError | null } | null>(null);
  const last = previous.current;
  const oldSnapshot = last?.room === room ? last.session.getSnapshot() : null;
  const refusal = last?.token && oldSnapshot?.status === 'refused' && !oldSnapshot.view ? oldSnapshot.reason : last?.room === room ? last.refusal : null;
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  previous.current = { room, session, token, refusal: snapshot.status === 'live' ? null : refusal };
  const rest = useMemo(() => options.rest ?? createRestClient({ credentials: store }), [options.rest, store]);
  return { ...snapshot, reason: snapshot.status === 'refused' ? refusal ?? snapshot.reason : snapshot.reason, clock: session.clock, subscribeNotices: session.subscribeNotices, send: session.send, storageWarning: store.warning, needsCredentials: role !== 'display' && !token, rest };
}
export function useHostSession(roomCode: string, options: SessionHookOptions = {}) { return useRoleSession('host', roomCode, options); }
export function useDisplaySession(roomCode: string, options: SessionHookOptions = {}) {
  const { send: _send, ...session } = useRoleSession('display', roomCode, options); return session;
}
export function usePlayerSession(roomCode: string, options: SessionHookOptions = {}) {
  const session = useRoleSession('player', roomCode, options);
  const store = options.credentials ?? credentials;
  return { ...session,
    join: (name: string) => session.rest.join(roomCode, { name, deviceId: store.getDeviceId(roomCode) }),
    rejoin: (location: { search: string }) => { const rejoinToken = parseRejoinToken(location); if (!rejoinToken) return Promise.reject(new Error('No rejoin token in this link.')); return session.rest.rejoin(roomCode, { rejoinToken }); },
  };
}
