import { randomUUID } from 'node:crypto';
import { addBotsRequestSchema, BOT_DEVICE_ID_PREFIX, DEFAULT_TEAM_NAMES, roomCodeSchema, roomRoute, REST_ROUTES } from '../shared/src/index';
import type { BotsResponse, JoinResponse, PlayerView, PublicRoomResponse } from '../shared/src/index';
import { baseUrl, ProtocolError, ProtocolSession, requestJson, type PlayerInput } from './protocol';
import { botName, planBid, PriceMemory, type BidPlan } from './strategy';

export interface PlayerFleetOptions {
  decisionDelayScale?: number;
  onState?: (view: PlayerView) => void;
  onStatus?: (message: string) => void;
  onEmpty?: (roomCode: string) => void;
}
export interface AddPlayersOptions { baseUrl: string; roomCode: string; count: number; seed?: number }

class BotPlayer {
  readonly session: ProtocolSession<'player'>;
  private readonly memory = new PriceMemory();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private stopped = false;
  private plan: BidPlan | null = null;
  private planKey = '';
  private decision: { key: string; deadlineAt: number; targetAt: number } | null = null;
  private previousQuestion = '';
  private previousValue: BidPlan['value'] | undefined;
  private retryAt = 0;
  private announcedOffline = false;

  constructor(url: string, roomCode: string, readonly identity: JoinResponse, private readonly ordinal: number,
    private readonly seed: number, private readonly options: PlayerFleetOptions & { onStopped: () => void }) {
    this.session = new ProtocolSession(url, { role: 'player', roomCode, playerToken: identity.playerToken });
    this.session.subscribe(() => {
      if (this.stopped) return;
      const view = this.session.view;
      if (this.session.connected && view) {
        if (this.announcedOffline) this.options.onStatus?.(`${botName(ordinal)} reconnected.`);
        this.announcedOffline = false;
        this.memory.observe(view);
        this.options.onState?.(view);
        if (view.phase === 'ended') { this.stop(); return; }
      } else if (this.session.failure) {
        this.options.onStatus?.(`${botName(ordinal)} stopped: ${this.session.failure.message}`);
        this.stop(); return;
      } else if (!this.announcedOffline) {
        this.options.onStatus?.(`${botName(ordinal)} reconnecting…`);
        this.announcedOffline = true;
      }
      this.schedule();
    });
  }

  async start(signal: AbortSignal): Promise<void> {
    this.session.start();
    await this.session.waitFor(view => view.ownTeam !== null, 15_000, signal);
  }
  get view(): PlayerView | null { return this.session.view; }
  get active(): boolean { return !this.stopped; }
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.session.stop();
    this.options.onStopped();
  }
  private schedule(delay?: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.stopped || this.busy || !this.session.connected) return;
    const remainingRetry = Math.max(0, this.retryAt - Date.now());
    const wait = Math.max(delay ?? 0, remainingRetry);
    // Zero-delay simulations act on the current snapshot without waiting behind state bursts.
    if (this.options.decisionDelayScale === 0 && wait === 0) { void this.act(); return; }
    this.timer = setTimeout(() => { this.timer = null; void this.act(); }, wait);
  }
  private async command(input: PlayerInput): Promise<void> {
    this.busy = true;
    try {
      const ack = await this.session.send(input);
      // State/capacity can change between seeing a snapshot and submitting. Reconsider a fresh view.
      this.retryAt = ack.ok ? 0 : Date.now() + (ack.error.code === 'RATE_LIMITED' ? 1000 : 250);
      if (!ack.ok) this.options.onStatus?.(`${botName(this.ordinal)} ${input.type}: ${ack.error.code} — ${ack.error.message}`);
      if (!ack.ok && ['UNAUTHORIZED', 'NOT_FOUND', 'ROOM_NOT_FOUND'].includes(ack.error.code)) this.stop();
    } finally { this.busy = false; this.schedule(); }
  }
  private async act(): Promise<void> {
    const view = this.view;
    if (this.stopped || !this.session.connected || !view) return;
    if (!view.players.some(player => player.id === this.identity.playerId)) { this.stop(); return; }
    if (!view.ownTeam) {
      if (!view.registrationOpen) return;
      // Never move another player or claim a human's captaincy. New teams first, then least occupied.
      if (view.teams.length < view.settings.maxTeams) {
        const names = new Set(view.teams.map(team => team.name.toLowerCase()));
        const name = DEFAULT_TEAM_NAMES.find(name => !names.has(name.toLowerCase()));
        if (name) await this.command({ type: 'team.create', name });
      } else {
        const team = view.teams.filter(team => team.memberIds.length < view.settings.teamCapacity)
          .sort((a, b) => a.memberIds.length - b.memberIds.length)[0];
        if (team) await this.command({ type: 'team.join', teamId: team.id });
      }
      return;
    }
    const active = view.activeQuestion;
    if (view.phase !== 'question' || active?.stage !== 'bidding' || active.timer.status !== 'running') {
      this.decision = null;
      return;
    }
    if (!active.eligibleTeamIds.includes(view.ownTeam.teamId)) return;
    const team = view.teams.find(team => team.id === view.ownTeam!.teamId);
    if (!team) return;
    const key = `${active.id}:${active.attempt}`;
    if (key !== this.planKey) {
      this.previousValue = this.previousQuestion === active.id ? this.plan?.value : undefined;
      this.plan = planBid(this.seed, this.ordinal, active.question, active.attempt, this.memory, this.previousValue);
      this.planKey = key; this.previousQuestion = active.id;
    }
    const plan = this.plan!;
    const isCaptain = team.captainId === this.identity.playerId;
    const suggested = view.ownTeam.suggestions.some(suggestion => suggestion.playerId === this.identity.playerId);
    // Captains must not wait for a suggestion acknowledgement behind the team's state bursts.
    // Deliberate misses still suggest, but never submit a late official bid.
    const type = isCaptain && !plan.missesDeadline ? 'bid.submit' : 'suggestion.set';
    if (type === 'bid.submit' ? view.ownTeam.lockedBid : suggested) return;
    const serverNow = Date.now() + this.session.serverOffset;
    const remainingMs = active.timer.deadlineAt - serverNow;
    if (remainingMs <= 0) return;
    const decisionKey = `${key}:${view.ownTeam.teamId}:${type}`;
    if (this.decision?.key !== decisionKey || this.decision.deadlineAt !== active.timer.deadlineAt) {
      const fraction = (type === 'bid.submit' ? plan.bidFraction : plan.suggestionFraction) * (this.options.decisionDelayScale ?? 1);
      // Reserve a second for transport and room broadcasts; short countdowns act immediately.
      // Anchor once so teammate snapshots cannot repeatedly postpone the decision.
      this.decision = { key: decisionKey, deadlineAt: active.timer.deadlineAt, targetAt: serverNow + Math.max(0, remainingMs - 1000) * fraction };
    }
    if (serverNow < this.decision.targetAt) { this.schedule(this.decision.targetAt - serverNow); return; }
    await this.command({ type, value: plan.value });
  }
}

interface RoomFleet {
  url: string; seed: number; nextOrdinal: number; players: BotPlayer[];
  abort: AbortController; work: Promise<unknown>; view: PlayerView | null;
}

/** Shared by the in-process controller and remote CLI. Only HTTP and player sockets enter a room. */
export class PlayerFleet {
  private rooms = new Map<string, RoomFleet>();
  private closed = false;
  constructor(private readonly options: PlayerFleetOptions = {}) {
    const scale = options.decisionDelayScale ?? 1;
    if (!Number.isFinite(scale) || scale < 0 || scale > 1) throw new Error('Decision delay scale must be between 0 and 1.');
  }

  add(input: AddPlayersOptions): Promise<BotsResponse> {
    if (this.closed) return Promise.reject(new ProtocolError('CONFLICT', 'Bot controller is closed.'));
    const roomCode = roomCodeSchema.parse(input.roomCode);
    const url = baseUrl(input.baseUrl);
    const { count } = addBotsRequestSchema.parse({ count: input.count });
    if (input.seed !== undefined && !Number.isSafeInteger(input.seed)) throw new ProtocolError('BAD_REQUEST', 'Seed must be an integer.');
    let room = this.rooms.get(roomCode);
    if (room && room.url !== url) throw new ProtocolError('CONFLICT', 'Room is already connected to another server.');
    if (!room) {
      room = { url, seed: input.seed ?? 1, nextOrdinal: 1, players: [], abort: new AbortController(), work: Promise.resolve(), view: null };
      this.rooms.set(roomCode, room);
    }
    const current = room;
    const task = current.work.then(() => this.addToRoom(current, roomCode, count));
    current.work = task.catch(() => {});
    return task;
  }
  private async addToRoom(room: RoomFleet, roomCode: string, count: number): Promise<BotsResponse> {
    const added: string[] = [];
    for (let index = 0; index < count; index++) {
      room.abort.signal.throwIfAborted();
      const publicRoom = await requestJson<PublicRoomResponse>(`${room.url}${roomRoute(REST_ROUTES.roomPublic, roomCode)}`, { signal: room.abort.signal });
      if (!publicRoom.registrationOpen) throw new ProtocolError('REGISTRATION_CLOSED', 'Open registration before adding bots.');
      const view = room.view;
      if (view && view.players.length >= view.settings.maxTeams * view.settings.teamCapacity) break;
      if (!publicRoom.canCreateTeam && publicRoom.teams.every(team => team.freeSeats === 0)) break;
      if (room.players.filter(player => player.active).length >= 80) break;
      const ordinal = room.nextOrdinal++;
      const deviceId = `${BOT_DEVICE_ID_PREFIX}${randomUUID()}`;
      let identity: JoinResponse | undefined;
      for (let collision = 0; collision < 80; collision++) {
        try {
          identity = await requestJson<JoinResponse>(`${room.url}${roomRoute(REST_ROUTES.players, roomCode)}`, {
            method: 'POST', body: { name: botName(ordinal + collision * 80), deviceId }, signal: room.abort.signal,
          });
          break;
        } catch (error) { if (!(error instanceof ProtocolError) || error.code !== 'NAME_TAKEN') throw error; }
      }
      if (!identity) throw new ProtocolError('NAME_TAKEN', 'Could not find an unused bot name.');
      room.abort.signal.throwIfAborted();
      const bot = new BotPlayer(room.url, roomCode, identity, ordinal, room.seed, {
        ...this.options,
        onState: view => { room.view = view; this.options.onState?.(view); },
        onStopped: () => { if (room.players.every(player => !player.active)) this.options.onEmpty?.(roomCode); },
      });
      room.players.push(bot);
      try { await bot.start(room.abort.signal); } catch (error) { bot.stop(); throw error; }
      added.push(identity.playerId);
    }
    this.options.onStatus?.(`Joined ${added.length} bots in ${roomCode}; ${room.view?.teams.length ?? 0} teams.`);
    return { playerIds: added };
  }
  async remove(input: string): Promise<BotsResponse> {
    const code = roomCodeSchema.parse(input);
    const room = this.rooms.get(code);
    if (!room) return { playerIds: [] };
    room.abort.abort();
    for (const player of room.players) player.stop();
    await room.work;
    if (this.rooms.get(code) === room) this.rooms.delete(code);
    return { playerIds: room.players.map(player => player.identity.playerId) };
  }
  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.rooms.keys()].map(code => this.remove(code)));
  }
}
