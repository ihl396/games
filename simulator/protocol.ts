import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { errorCodeSchema } from '../shared/src/index';
import type {
  Ack, AppError, ClientToServerEvents, DisplayView, HandshakeAuth, HostCommand, HostCommandData,
  HostView, PlayerCommand, PlayerView, ServerToClientEvents,
} from '../shared/src/index';

type WithoutId<T> = T extends unknown ? Omit<T, 'commandId'> : never;
export type HostInput = WithoutId<HostCommand>;
export type PlayerInput = WithoutId<PlayerCommand>;
type Role = HandshakeAuth['role'];
type ViewFor<R extends Role> = R extends 'player' ? PlayerView : R extends 'host' ? HostView : DisplayView;

export class ProtocolError extends Error {
  constructor(readonly code: AppError['code'], message: string) { super(message); }
}

export function baseUrl(input: string): string {
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ProtocolError('BAD_REQUEST', 'Use an HTTP(S) server URL without credentials, query or fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

export async function requestJson<T>(url: string, options: {
  method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; token?: string; signal?: AbortSignal;
} = {}): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers: { 'Content-Type': 'application/json', ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}) },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const error = readError(data && typeof data === 'object' && 'error' in data ? data.error : data);
    throw new ProtocolError(error?.code ?? 'INTERNAL', error?.message ?? `HTTP ${response.status}`);
  }
  return data as T;
}

function readError(value: unknown): AppError | null {
  if (!value || typeof value !== 'object' || !('code' in value) || !('message' in value)) return null;
  const code = errorCodeSchema.safeParse(value.code);
  return code.success && typeof value.message === 'string' ? { code: code.data, message: value.message } : null;
}

interface Pending {
  command: HostCommand | PlayerCommand;
  resolve: (ack: Ack<HostCommandData>) => void;
  timer: ReturnType<typeof setTimeout> | null;
  biddingScope: { questionId: string; attempt: number; teamId: string | null } | null;
}

/** Node protocol transport: no browser globals, game rules, or server imports. */
export class ProtocolSession<R extends Role> {
  private readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  private listeners = new Set<() => void>();
  private pending = new Map<string, Pending>();
  private retry: ReturnType<typeof setTimeout> | null = null;
  private retryMs = 250;
  private active = false;
  private fresh = false;
  private hasClock = false;
  view: ViewFor<R> | null = null;
  failure: ProtocolError | null = null;
  serverOffset = 0;

  constructor(url: string, readonly auth: Extract<HandshakeAuth, { role: R }>) {
    this.socket = io(baseUrl(url), { auth, autoConnect: false, reconnection: false, forceNew: true, timeout: 5000 });
    this.socket.on('connect', () => {
      const sentAt = Date.now();
      this.socket.emit('time:sync', serverNow => {
        if (!this.active) return;
        const sample = serverNow - (sentAt + Date.now()) / 2;
        this.serverOffset = this.hasClock ? Math.max(this.serverOffset, sample) : sample;
        this.hasClock = true;
      });
    });
    this.socket.on('state', view => {
      if (!this.active || view.role !== auth.role || view.roomCode !== auth.roomCode) return;
      if (this.view && view.version < this.view.version) return;
      this.view = view as ViewFor<R>;
      const sample = view.serverNow - Date.now();
      // A queued snapshot measures transport delay as well as clock skew. Keep the least delayed
      // observation so a burst of teammate suggestions cannot move our deadline into the future.
      this.serverOffset = this.hasClock ? Math.max(this.serverOffset, sample) : sample;
      this.hasClock = true;
      this.fresh = true;
      this.retryMs = 250;
      for (const pending of this.pending.values()) if (!pending.timer) this.transmit(pending);
      this.notify();
    });
    this.socket.on('disconnect', () => this.reconnect());
    this.socket.on('connect_error', error => {
      const detail = readError(error.data);
      if (detail && ['UNAUTHORIZED', 'FORBIDDEN', 'ROOM_NOT_FOUND', 'NOT_FOUND', 'BAD_REQUEST'].includes(detail.code)) {
        this.stop(new ProtocolError(detail.code, detail.message));
      } else this.reconnect();
    });
  }

  get connected(): boolean { return this.active && this.socket.connected && this.fresh; }
  get stopped(): boolean { return !this.active; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private notify(): void { for (const listener of this.listeners) listener(); }
  start(): void { if (!this.active && !this.failure) { this.active = true; this.socket.connect(); } }
  stop(reason = new ProtocolError('CONFLICT', 'Session stopped.')): void {
    this.active = false;
    this.fresh = false;
    this.failure = reason;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.socket.disconnect();
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: { code: reason.code, message: reason.message } });
    }
    this.pending.clear();
    this.notify();
    this.listeners.clear();
    this.socket.removeAllListeners();
  }
  private reconnect(): void {
    if (!this.active) return;
    this.fresh = false;
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.timer = null;
    }
    if (!this.retry) {
      this.retry = setTimeout(() => {
        this.retry = null;
        if (this.active) this.socket.connect();
      }, this.retryMs);
      this.retryMs = Math.min(5000, this.retryMs * 2);
    }
    this.notify();
  }
  send(input: R extends 'host' ? HostInput : R extends 'player' ? PlayerInput : never): Promise<Ack<HostCommandData>> {
    if (!this.active) return Promise.resolve({ ok: false, error: { code: 'CONFLICT', message: 'Session stopped.' } });
    return new Promise(resolve => {
      const command = { ...input, commandId: randomUUID() } as HostCommand | PlayerCommand;
      const view = this.view;
      const active = view?.activeQuestion;
      const biddingScope = view?.role === 'player' && active && (command.type === 'bid.submit' || command.type === 'suggestion.set')
        ? { questionId: active.id, attempt: active.attempt, teamId: view.ownTeam?.teamId ?? null } : null;
      const pending: Pending = { command, resolve, timer: null, biddingScope };
      this.pending.set(command.commandId, pending);
      this.transmit(pending);
    });
  }
  private transmit(pending: Pending): void {
    if (!this.connected || pending.timer) return;
    const scope = pending.biddingScope;
    const view = this.view;
    if (scope && view?.role === 'player' && (view.activeQuestion?.id !== scope.questionId || view.activeQuestion.attempt !== scope.attempt
      || view.activeQuestion.stage !== 'bidding' || view.ownTeam?.teamId !== scope.teamId)) {
      this.pending.delete(pending.command.commandId);
      pending.resolve({ ok: false, error: { code: 'BIDDING_CLOSED', message: 'The question or team changed while reconnecting.' } });
      return;
    }
    if (scope && view?.role === 'player' && view.activeQuestion?.stage === 'bidding') {
      const timer = view.activeQuestion.timer;
      if (timer.status !== 'running' || Date.now() + this.serverOffset >= timer.deadlineAt) {
        this.pending.delete(pending.command.commandId);
        pending.resolve({ ok: false, error: timer.status === 'paused'
          ? { code: 'PAUSED', message: 'The countdown is paused.' }
          : { code: 'BIDDING_CLOSED', message: 'The bidding deadline has passed.' } });
        return;
      }
    }
    pending.timer = setTimeout(() => {
      pending.timer = null;
      this.socket.disconnect();
      this.reconnect();
    }, 3000);
    const receive = (ack: Ack<HostCommandData>) => {
      if (!this.pending.delete(pending.command.commandId)) return;
      if (pending.timer) clearTimeout(pending.timer);
      pending.resolve(ack);
    };
    if (this.auth.role === 'host') this.socket.emit('host:command', pending.command as HostCommand, receive);
    else this.socket.emit('player:command', pending.command as PlayerCommand, ack => receive(ack.ok ? { ok: true } : ack));
  }
  waitFor(predicate: (view: ViewFor<R>) => boolean, timeoutMs = 15_000, signal?: AbortSignal): Promise<ViewFor<R>> {
    return new Promise((resolve, reject) => {
      let unsubscribe = () => {};
      const finish = (error?: Error, view?: ViewFor<R>) => {
        clearTimeout(timer); unsubscribe(); signal?.removeEventListener('abort', aborted);
        if (error) reject(error); else resolve(view!);
      };
      const aborted = () => finish(new ProtocolError('CONFLICT', 'Operation interrupted.'));
      const timer = setTimeout(() => finish(new Error('Timed out waiting for server state.')), timeoutMs);
      const check = () => {
        if (this.connected && this.view && predicate(this.view)) finish(undefined, this.view);
        else if (this.failure) finish(this.failure);
      };
      unsubscribe = this.subscribe(check);
      signal?.addEventListener('abort', aborted, { once: true });
      if (signal?.aborted) aborted(); else check();
    });
  }
}
