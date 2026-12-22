import { io } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultGameSettings } from '../shared/src/index';
import type { Ack, PlayerView, TimerState } from '../shared/src/index';
import { ProtocolSession } from './protocol';

vi.mock('socket.io-client');

class FakeSocket {
  connected = false;
  readonly sent: { event: string; args: unknown[] }[] = [];
  private handlers = new Map<string, (...args: never[]) => void>();
  on(event: string, listener: (...args: never[]) => void) { this.handlers.set(event, listener); return this; }
  emit(event: string, ...args: unknown[]) { this.sent.push({ event, args }); return this; }
  serverEmit(event: string, ...args: unknown[]) { this.handlers.get(event)?.(...args as never[]); }
  connect() { this.connected = true; this.serverEmit('connect'); return this; }
  disconnect() { this.connected = false; this.serverEmit('disconnect'); return this; }
  removeAllListeners() { this.handlers.clear(); return this; }
  get commands() { return this.sent.filter(message => message.event === 'player:command'); }
}

function playerView(timer: TimerState): PlayerView {
  return {
    role: 'player', playerId: 'player', roomCode: 'ABC234', version: 1, serverNow: Date.now(),
    phase: 'question', registrationOpen: false, settings: defaultGameSettings(), teams: [], players: [],
    leaderboard: [], round: null, joinUrl: 'http://localhost/play/ABC234', final: null, tiebreakResults: [],
    ownTeam: { teamId: 'team', lockedBid: null, suggestions: [], canClaimCaptain: false },
    activeQuestion: {
      id: 'question', type: 'single', stage: 'bidding', roundId: null, questionNumber: 1, questionCount: 1,
      attempt: 1, eligibleTeamIds: ['team'], lockedTeamIds: [], presentationStep: 0, timer,
      question: {
        id: 'question', type: 'single', product: {
          id: 'product', name: 'Gift', brand: 'Workshop', description: 'Gift', packageSize: '1', specs: [],
          category: 'novelty', retailer: 'Shop', membershipPricing: false, imageUrl: '/gift.svg',
        },
      },
    },
  };
}

const sessions: ProtocolSession<'player'>[] = [];
function start(timer: TimerState) {
  const socket = new FakeSocket();
  vi.mocked(io).mockReturnValue(socket as unknown as ReturnType<typeof io>);
  const session = new ProtocolSession('http://localhost', { role: 'player', roomCode: 'ABC234', playerToken: 'token' });
  sessions.push(session);
  session.start();
  socket.serverEmit('state', playerView(timer));
  return { socket, session };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1000); });
afterEach(() => { for (const session of sessions.splice(0)) session.stop(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('bot protocol deadline guards', () => {
  it('does not move the server clock backwards for a delayed time sync or send a visibly late bid', async () => {
    const { socket, session } = start({ status: 'running', durationMs: 1000, deadlineAt: 1150 });
    const sync = socket.sent.find(message => message.event === 'time:sync')!.args[0] as (serverNow: number) => void;
    await vi.advanceTimersByTimeAsync(200);
    sync(1000);
    expect(session.serverOffset).toBe(0);
    await expect(session.send({ type: 'bid.submit', value: { kind: 'price', amountCents: 100 } }))
      .resolves.toMatchObject({ ok: false, error: { code: 'BIDDING_CLOSED' } });
    expect(socket.commands).toHaveLength(0);
  });

  it.each(['bid.submit', 'suggestion.set'] as const)('does not send %s at the visible deadline even when grace is configured', async type => {
    const { socket, session } = start({ status: 'running', durationMs: 1000, deadlineAt: 1000 });
    await expect(session.send({ type, value: { kind: 'price', amountCents: 100 } }))
      .resolves.toMatchObject({ ok: false, error: { code: 'BIDDING_CLOSED' } });
    expect(socket.commands).toHaveLength(0);
  });

  it.each([
    { timer: { status: 'running', durationMs: 1000, deadlineAt: 1250 } as TimerState, code: 'BIDDING_CLOSED' },
    { timer: { status: 'expired', durationMs: 1000 } as TimerState, code: 'BIDDING_CLOSED' },
    { timer: { status: 'paused', durationMs: 1000, remainingMs: 750 } as TimerState, code: 'PAUSED' },
  ])('does not retransmit a pending bid into a $timer.status countdown', async ({ timer, code }) => {
    const { socket, session } = start({ status: 'running', durationMs: 1000, deadlineAt: 2000 });
    const pending = session.send({ type: 'bid.submit', value: { kind: 'price', amountCents: 100 } });
    expect(socket.commands).toHaveLength(1);
    socket.disconnect();
    await vi.advanceTimersByTimeAsync(250);
    socket.serverEmit('state', playerView(timer));
    await expect(pending).resolves.toMatchObject({ ok: false, error: { code } });
    expect(socket.commands).toHaveLength(1);
  });

  it('retransmits an unexpired bid with the same id and preserves a server refusal', async () => {
    const timer: TimerState = { status: 'running', durationMs: 1000, deadlineAt: 2000 };
    const { socket, session } = start(timer);
    const pending = session.send({ type: 'bid.submit', value: { kind: 'price', amountCents: 100 } });
    socket.disconnect();
    await vi.advanceTimersByTimeAsync(250);
    socket.serverEmit('state', playerView(timer));
    expect(socket.commands).toHaveLength(2);
    expect(socket.commands[1]!.args[0]).toEqual(socket.commands[0]!.args[0]);
    const refusal: Ack = { ok: false, error: { code: 'BIDDING_CLOSED', message: 'The bidding deadline has passed.' } };
    const acknowledge = socket.commands[1]!.args[1] as (ack: Ack) => void;
    acknowledge(refusal);
    await expect(pending).resolves.toEqual(refusal);
  });
});
