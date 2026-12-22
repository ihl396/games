import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultGameSettings } from '../shared/src/index';
import type { Ack, PlayerView, PublicQuestion, TimerState } from '../shared/src/index';
import { PlayerFleet, type PlayerFleetOptions } from './players';
import type { PlayerInput } from './protocol';
import { planBid, PriceMemory } from './strategy';

interface FakeSession {
  view: PlayerView;
  connected: boolean;
  serverOffset: number;
  sent: { input: PlayerInput; at: number }[];
  publish(view: PlayerView): void;
}

const transport = vi.hoisted(() => ({ sessions: [] as FakeSession[], initialView: null as PlayerView | null, holdAck: false }));
vi.mock('./protocol', async importOriginal => {
  const original = await importOriginal<typeof import('./protocol')>();
  return {
    ...original,
    requestJson: vi.fn(async (url: string) => url.endsWith('/public')
      ? { roomCode: 'ABC234', registrationOpen: true, canCreateTeam: true, teams: [] }
      : { playerId: 'bot-1', playerToken: 'player-token' }),
    ProtocolSession: class implements FakeSession {
      view = structuredClone(transport.initialView!);
      connected = false;
      serverOffset = 0;
      failure = null;
      sent: { input: PlayerInput; at: number }[] = [];
      private listeners = new Set<() => void>();
      private acknowledge: ((ack: Ack) => void) | undefined;
      constructor() { transport.sessions.push(this); }
      subscribe(listener: () => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
      start() { this.connected = true; this.publish(this.view); }
      stop() { this.connected = false; this.acknowledge?.({ ok: false, error: { code: 'CONFLICT', message: 'Session stopped.' } }); }
      waitFor() { return Promise.resolve(this.view); }
      publish(view: PlayerView) { this.view = structuredClone(view); for (const listener of this.listeners) listener(); }
      send(input: PlayerInput): Promise<Ack> {
        this.sent.push({ input, at: Date.now() + this.serverOffset });
        if (transport.holdAck) return new Promise(resolve => { this.acknowledge = resolve; });
        const view = structuredClone(this.view);
        if (input.type === 'bid.submit') view.ownTeam!.lockedBid = input.value;
        if (input.type === 'suggestion.set') view.ownTeam!.suggestions.push({ playerId: 'bot-1', value: input.value, updatedAt: Date.now() });
        this.publish(view);
        return Promise.resolve({ ok: true });
      }
    },
  };
});

const question: PublicQuestion = {
  id: 'timer-gift', type: 'single', product: {
    id: 'gift', name: 'Mystery gift', brand: 'Workshop', description: 'A gift', packageSize: '1 unit', specs: [],
    category: 'novelty', retailer: 'Corner shop', membershipPricing: false, imageUrl: '/media/gift.svg',
  },
};
const seedFor = (miss: boolean) => Array.from({ length: 1000 }, (_, index) => index)
  .find(seed => planBid(seed, 1, question, 1, new PriceMemory()).missesDeadline === miss)!;
const regularSeed = seedFor(false);
const missingSeed = seedFor(true);

function lobby(): PlayerView {
  return {
    role: 'player', roomCode: 'ABC234', version: 1, serverNow: Date.now(), phase: 'lobby', registrationOpen: true,
    settings: defaultGameSettings(), playerId: 'bot-1',
    players: [{ id: 'bot-1', name: 'Jolly Elf 1', teamId: 'team-1', isBot: true }],
    teams: [{ id: 'team-1', name: 'The Sleighers', colour: 'red', icon: 'santa', memberIds: ['bot-1'], captainId: 'bot-1', totalPoints: 0 }],
    ownTeam: { teamId: 'team-1', lockedBid: null, suggestions: [], canClaimCaptain: false },
    leaderboard: [], round: null, joinUrl: 'http://localhost/play/ABC234', final: null, tiebreakResults: [], activeQuestion: null,
  };
}
function bidding(session: FakeSession, timer: TimerState): PlayerView {
  return {
    ...structuredClone(session.view), phase: 'question', serverNow: Date.now() + session.serverOffset,
    activeQuestion: {
      id: question.id, type: question.type, roundId: 'round1', questionNumber: 1, questionCount: 5,
      attempt: 1, eligibleTeamIds: ['team-1'], stage: 'bidding', question, presentationStep: 0, lockedTeamIds: [], timer,
    },
  };
}

const fleets: PlayerFleet[] = [];
async function start(seed = regularSeed, options: PlayerFleetOptions = {}): Promise<FakeSession> {
  transport.initialView = lobby();
  const fleet = new PlayerFleet(options); fleets.push(fleet);
  await fleet.add({ baseUrl: 'http://localhost', roomCode: 'ABC234', count: 1, seed });
  return transport.sessions.at(-1)!;
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); transport.sessions = []; transport.holdAck = false; });
afterEach(async () => { for (const fleet of fleets.splice(0)) await fleet.close(); vi.useRealTimers(); });

describe('bot countdown scheduling', () => {
  it.each([1, 2, 5, 15, 30, 45, 90, 3600])('submits a captain bid before a %i-second deadline at the normal pace', async seconds => {
    const session = await start();
    const deadlineAt = Date.now() + seconds * 1000;
    session.publish(bidding(session, { status: 'running', durationMs: seconds * 1000, deadlineAt }));
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    expect(session.sent).toHaveLength(1);
    expect(session.sent[0]!.input.type).toBe('bid.submit');
    expect(session.sent[0]!.at).toBeLessThan(deadlineAt);
  });

  it('sends the official bid first without waiting for a suggestion acknowledgement', async () => {
    const session = await start();
    transport.holdAck = true;
    session.publish(bidding(session, { status: 'running', durationMs: 1000, deadlineAt: Date.now() + 1000 }));
    await vi.advanceTimersByTimeAsync(10);
    expect(session.sent.map(sent => sent.input.type)).toEqual(['bid.submit']);
  });

  it('uses the remaining server time when the first snapshot arrives near the deadline', async () => {
    const session = await start();
    session.serverOffset = 5000;
    const deadlineAt = Date.now() + session.serverOffset + 100;
    session.publish(bidding(session, { status: 'running', durationMs: 30_000, deadlineAt }));
    await vi.advanceTimersByTimeAsync(10);
    expect(session.sent).toHaveLength(1);
    expect(session.sent[0]!.at).toBeLessThan(deadlineAt);
  });

  it('does not postpone its decision when teammate snapshots keep arriving', async () => {
    const control = await start();
    const busy = await start();
    const deadlineAt = Date.now() + 5000;
    for (const session of [control, busy]) session.publish(bidding(session, { status: 'running', durationMs: 5000, deadlineAt }));
    for (let elapsed = 0; elapsed < 4500; elapsed += 50) {
      await vi.advanceTimersByTimeAsync(50);
      busy.publish({ ...busy.view, version: busy.view.version + 1, serverNow: Date.now() });
    }
    expect(control.sent).toHaveLength(1);
    expect(busy.sent).toHaveLength(1);
    expect(busy.sent[0]!.at).toBe(control.sent[0]!.at);
  });

  it('stops thinking while paused and fits the remaining countdown after resume', async () => {
    const session = await start();
    session.publish(bidding(session, { status: 'running', durationMs: 30_000, deadlineAt: Date.now() + 30_000 }));
    await vi.advanceTimersByTimeAsync(100);
    session.publish(bidding(session, { status: 'paused', durationMs: 30_000, remainingMs: 100 }));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(session.sent).toEqual([]);
    const deadlineAt = Date.now() + 100;
    session.publish(bidding(session, { status: 'running', durationMs: 30_000, deadlineAt }));
    await vi.advanceTimersByTimeAsync(10);
    expect(session.sent).toHaveLength(1);
    expect(session.sent[0]!.at).toBeLessThan(deadlineAt);
  });

  it('recalculates its decision when the host extends the deadline', async () => {
    const session = await start();
    const openedAt = Date.now();
    session.publish(bidding(session, { status: 'running', durationMs: 5000, deadlineAt: openedAt + 5000 }));
    await vi.advanceTimersByTimeAsync(100);
    session.publish(bidding(session, { status: 'running', durationMs: 5000, deadlineAt: openedAt + 15_000 }));
    await vi.advanceTimersByTimeAsync(4900);
    expect(session.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(session.sent).toHaveLength(1);
    expect(session.sent[0]!.at).toBeLessThan(openedAt + 15_000);
  });

  it.each([0, -1])('sends nothing when the visible deadline has %i milliseconds remaining', async remainingMs => {
    const session = await start();
    session.serverOffset = 5000;
    session.publish(bidding(session, { status: 'running', durationMs: 1000, deadlineAt: Date.now() + session.serverOffset + remainingMs }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(session.sent).toEqual([]);
  });

  it('drops a scheduled action if the event loop resumes after its deadline', async () => {
    const session = await start();
    const deadlineAt = Date.now() + 5000;
    session.publish(bidding(session, { status: 'running', durationMs: 5000, deadlineAt }));
    await vi.advanceTimersByTimeAsync(1);
    vi.setSystemTime(deadlineAt + 1);
    await vi.runAllTimersAsync();
    expect(session.sent).toEqual([]);
  });

  it('deliberately misses by withholding the bid instead of sending it late', async () => {
    const session = await start(missingSeed);
    session.publish(bidding(session, { status: 'running', durationMs: 1000, deadlineAt: Date.now() + 1000 }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(session.sent.map(sent => sent.input.type)).toEqual(['suggestion.set']);
  });

  it('sends immediately in accelerated simulations without changing the seeded bid', async () => {
    const session = await start(regularSeed, { decisionDelayScale: 0 });
    session.publish(bidding(session, { status: 'running', durationMs: 30_000, deadlineAt: Date.now() + 30_000 }));
    expect(session.sent).toHaveLength(1);
    expect(session.sent[0]).toEqual({ at: Date.now(), input: { type: 'bid.submit', value: planBid(regularSeed, 1, question, 1, new PriceMemory()).value } });
  });
});
