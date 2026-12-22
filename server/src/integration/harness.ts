import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { expect } from 'vitest';
import type {
  Ack, ClientToServerEvents, CreateRoomResponse, ExportJsonResponse, GameSettingsPatch, HandshakeAuth,
  HostCommand, HostCommandData, HostLoginResponse, HostView, JoinResponse, PlayerCommand,
  PlayerView, RoomView, ServerToClientEvents,
} from '../../../shared/src/index';
import { createFixtureBank } from '../../../shared/src/testing/bank';
import { createApp } from '../compose';
import type { ComposedApp } from '../compose';
import { readConfig } from '../config';

export type Input<T> = T extends unknown ? Omit<T, 'commandId'> : never;
export interface WireMessage { event: string; payload: unknown; version: number | null }
export const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
let commandSequence = 0;
export const commandId = () => `integration-command-${++commandSequence}`;
export function success<T>(ack: Ack<T>): T | undefined {
  expect(ack, JSON.stringify(ack)).toMatchObject({ ok: true });
  if (!ack.ok) throw new Error(ack.error.message);
  return ack.data;
}

export class Peer<V extends RoomView = RoomView> {
  readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  readonly states: V[] = [];
  readonly wire: WireMessage[] = [];
  private tokens = 35;
  private refillAt = performance.now();

  constructor(baseUrl: string, readonly auth: HandshakeAuth | Record<string, unknown>) {
    this.socket = io(baseUrl, { auth, transports: ['websocket'], reconnection: false, autoConnect: false, forceNew: true });
    this.socket.onAny((event: string, ...args: unknown[]) => {
      if (event === 'state') this.states.push(args[0] as V);
      for (const payload of args) this.wire.push({ event, payload, version: this.states.at(-1)?.version ?? null });
    });
    this.socket.on('connect_error', error => {
      this.wire.push({ event: 'connect_error', payload: { message: error.message, ...('data' in error ? { data: error.data } : {}) }, version: null });
    });
  }
  get view(): V {
    const view = this.states.at(-1);
    if (!view) throw new Error('Socket has not received its first state');
    return view;
  }
  async connect(): Promise<this> {
    const initial = this.waitFor(() => this.states.length > 0);
    this.socket.connect();
    await initial;
    return this;
  }
  async waitFor(predicate: (view: V) => boolean, timeout = 2500): Promise<V> {
    if (this.states.length && predicate(this.view)) return this.view;
    return new Promise<V>((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.socket.off('state', state);
        this.socket.off('connect_error', failed);
        if (error) reject(error); else resolve(this.view);
      };
      const state = () => { if (predicate(this.view)) finish(); };
      const failed = (error: Error) => finish(error);
      const timer = setTimeout(() => finish(new Error(`State timeout (${this.auth.role}): ${JSON.stringify(this.states.at(-1)?.activeQuestion)}`)), timeout);
      this.socket.on('state', state);
      this.socket.on('connect_error', failed);
    });
  }
  async send(event: 'host:command' | 'player:command', command: unknown): Promise<Ack<HostCommandData | undefined>> {
    // Respect the real public command limiter; don't replace clocks or server rate limits.
    const now = performance.now();
    this.tokens = Math.min(35, this.tokens + (now - this.refillAt) / 55);
    this.refillAt = now;
    if (this.tokens < 1) { await pause((1 - this.tokens) * 55); this.refillAt = performance.now(); this.tokens = 1; }
    this.tokens--;
    const result = await new Promise<Ack<HostCommandData | undefined>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Ack timeout: ${JSON.stringify(command)}`)), 2500);
      const ack = (value: Ack<HostCommandData | undefined>) => { clearTimeout(timer); resolve(value); };
      if (event === 'host:command') this.socket.emit(event, command as HostCommand, ack);
      else this.socket.emit(event, command as PlayerCommand, ack);
    });
    this.wire.push({ event: `${event}:ack`, payload: result, version: this.states.at(-1)?.version ?? null });
    return result;
  }
  host(command: Input<HostCommand>, id = commandId()) { return this.send('host:command', { ...command, commandId: id }); }
  player(command: Input<PlayerCommand>, id = commandId()) { return this.send('player:command', { ...command, commandId: id }); }
  close() { this.socket.disconnect(); }
}

export class GameHarness {
  readonly root = mkdtempSync(path.join(tmpdir(), 'price-integration-'));
  readonly bank = createFixtureBank();
  readonly config = readConfig({ PORT: '0', HOST: '127.0.0.1', HOST_PASSWORD: randomUUID(), DATA_DIR: path.join(this.root, 'data'), PUBLIC_URL: 'http://party.example:3000' }, this.root);
  readonly peers: Peer[] = [];
  readonly publicHttp: { route: string; payload: unknown }[] = [];
  readonly secrets = new Set<string>();
  app: ComposedApp | undefined;
  baseUrl = '';
  hostToken = '';
  roomCode = '';
  host!: Peer<HostView>;

  constructor() {
    mkdirSync(this.config.contentDir, { recursive: true });
    writeFileSync(path.join(this.config.contentDir, 'bank.json'), JSON.stringify(this.bank));
    mkdirSync(path.join(this.config.contentDir, 'images', 'fallback'), { recursive: true });
    writeFileSync(path.join(this.config.contentDir, 'images', 'fallback', 'novelty.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>');
    mkdirSync(path.join(this.config.clientDistDir, 'assets'), { recursive: true });
    writeFileSync(path.join(this.config.clientDistDir, 'index.html'), '<!doctype html><div id="root"></div><script type="module" src="/assets/client.js"></script>');
    writeFileSync(path.join(this.config.clientDistDir, 'assets', 'client.js'), 'document.documentElement.dataset.loaded = "true";');
    for (const product of this.bank.products) {
      this.secrets.add(product.sourceUrl);
      if (product.model) this.secrets.add(product.model);
    }
  }
  async boot() {
    this.app = createApp(this.config);
    await new Promise<void>((resolve, reject) => {
      this.app!.server.once('error', reject);
      this.app!.server.listen(0, '127.0.0.1', () => { this.app!.server.off('error', reject); resolve(); });
    });
    this.baseUrl = `http://127.0.0.1:${(this.app.server.address() as AddressInfo).port}`;
  }
  async start(settings: GameSettingsPatch = {}) {
    await this.boot();
    this.hostToken = (await this.json<HostLoginResponse>('POST', '/api/host/login', { password: this.config.hostPassword })).hostToken;
    this.rememberToken(this.hostToken);
    this.roomCode = (await this.json<CreateRoomResponse>('POST', '/api/rooms', { settings: {
      timersSeconds: { single: 3, cart: 3, higherLower: 3, showcase: 3, tiebreaker: 3 }, bidGraceMs: 25, ...settings,
    } }, this.hostToken, 201)).roomCode;
    this.host = await this.connect<HostView>({ role: 'host', roomCode: this.roomCode, hostToken: this.hostToken });
    return this;
  }
  rememberToken(token: string) { this.secrets.add(createHash('sha256').update(token).digest('hex')); }
  async response(method: string, route: string, body?: unknown, token?: string) {
    const response = await fetch(`${this.baseUrl}${route}`, {
      method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(3000),
    });
    const text = await response.text();
    const payload: unknown = response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text;
    if (!token) this.publicHttp.push({ route: `${method} ${route}`, payload: { headers: Object.fromEntries(response.headers), body: payload } });
    return { response, payload, text };
  }
  async json<T>(method: string, route: string, body?: unknown, token?: string, status = 200): Promise<T> {
    const result = await this.response(method, route, body, token);
    expect(result.response.status, `${method} ${route}: ${result.text}`).toBe(status);
    return result.payload as T;
  }
  async join(index: number, deviceId = `integration-device-${index}`): Promise<JoinResponse> {
    this.secrets.add(deviceId);
    const result = await this.json<JoinResponse>('POST', `/api/rooms/${this.roomCode.toLowerCase()}/players`, { name: `Player ${index}`, deviceId });
    this.rememberToken(result.playerToken);
    return result;
  }
  async connect<V extends RoomView>(auth: HandshakeAuth): Promise<Peer<V>> {
    const peer = new Peer<V>(this.baseUrl, auth);
    this.peers.push(peer);
    return peer.connect();
  }
  player(session: JoinResponse) { return this.connect<PlayerView>({ role: 'player', roomCode: this.roomCode, playerToken: session.playerToken }); }
  async command(command: Input<HostCommand>, id?: string) {
    const ack = await this.host.host(command, id);
    success(ack);
    await this.sync();
    return ack;
  }
  async sync() {
    const version = this.host.view.version;
    await Promise.all(this.peers.filter(peer => peer.socket.connected).map(peer => peer.waitFor(view => view.version >= version)));
  }
  export() { return this.json<ExportJsonResponse>('GET', `/api/rooms/${this.roomCode}/export.json`, undefined, this.hostToken); }
  async stop() {
    for (const peer of this.peers) peer.close();
    if (this.app) { await this.app.close(); this.app = undefined; }
  }
  async close() { try { await this.stop(); } finally { rmSync(this.root, { recursive: true, force: true }); } }
}

export async function teams(game: GameHarness, sizes = [1, 1]) {
  const players: { session: JoinResponse; peer: Peer<PlayerView>; teamId: string }[] = [];
  const captains: Peer<PlayerView>[] = [];
  const teamIds: string[] = [];
  for (const [teamIndex, size] of sizes.entries()) {
    for (let member = 0; member < size; member++) {
      const session = await game.join(players.length);
      const peer = await game.player(session);
      if (member === 0) {
        success(await peer.player({ type: 'team.create', name: `Team ${teamIndex + 1}` }));
        captains.push(peer);
        teamIds.push(peer.view.ownTeam!.teamId);
      } else success(await peer.player({ type: 'team.join', teamId: teamIds[teamIndex]! }));
      players.push({ session, peer, teamId: teamIds[teamIndex]! });
    }
  }
  const latest = Math.max(...players.map(player => player.peer.view.version));
  await game.host.waitFor(view => view.version >= latest && view.players.length === players.length && view.teams.length === sizes.length);
  await game.sync();
  return { players, captains, teamIds };
}

export async function present(game: GameHarness) {
  expect(game.host.view.activeQuestion?.stage).toBe('preview');
  await game.command({ type: 'question.present' });
  expect(game.host.view.activeQuestion?.stage).toBe('presenting');
  const question = game.host.view.activeQuestion!.question;
  if (question.type === 'showcase') {
    for (let index = 0; index < question.items.length; index++) await game.command({ type: 'question.presentNext' });
  }
  await game.command({ type: 'bidding.open' });
  expect(game.host.view.activeQuestion?.stage).toBe('bidding');
}
export async function reveal(game: GameHarness) {
  if (game.host.view.activeQuestion!.stage === 'bidding') await game.command({ type: 'bidding.close' });
  expect(game.host.view.activeQuestion?.stage).toBe('closed');
  await game.command({ type: 'bids.reveal' });
  expect(game.host.view.activeQuestion?.stage).toBe('bids_revealed');
  await game.command({ type: 'price.reveal' });
  expect(game.host.view.activeQuestion?.stage).toBe('price_reveal');
  while (!game.host.view.activeQuestion!.revealProgress.totalRevealed) await game.command({ type: 'price.revealNext' });
  const id = commandId();
  await game.command({ type: 'results.show' }, id);
  expect(game.host.view.activeQuestion?.stage).toBe('results');
  return id;
}
