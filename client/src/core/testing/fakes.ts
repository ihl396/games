import { defaultGameSettings } from '../../../../shared/src/settings';
import type { DisplayView, HostView, PlayerView, PublicActiveQuestion, PublicProduct } from '../../../../shared/src/views';
import type { Ack, HostCommandData } from '../../../../shared/src/commands';
import type { ClientToServerEvents, HandshakeAuth } from '../../../../shared/src/protocol';
import type { SessionEvents, SessionSocket } from '../session';

export const TEST_TOKEN = 'test-credential-at-least-22-characters';
export const TEST_NOW = 1_800_000_000_000;
export const product: PublicProduct = { id: 'invented-lamp', name: 'Workshop Lamp', brand: 'Imaginary Workshop', description: 'An invented fixture lamp.', packageSize: '1 unit', specs: ['Warm light'], category: 'household', retailer: 'Pretend Shop', membershipPricing: false, imageUrl: '/media/lamp.svg' };
export function displayView(patch: Partial<DisplayView> = {}): DisplayView {
  return { role: 'display', roomCode: 'ABC234', version: 1, serverNow: TEST_NOW, phase: 'lobby', registrationOpen: true, settings: defaultGameSettings(), teams: [], players: [], leaderboard: [], round: null, joinUrl: 'http://party.test/play/ABC234', final: null, tiebreakResults: [], activeQuestion: null, ...patch };
}
export function playerView(patch: Partial<PlayerView> = {}): PlayerView { return { ...displayView(), role: 'player', playerId: 'player-1', ownTeam: null, ...patch }; }
export function hostView(patch: Partial<HostView> = {}): HostView { return { ...displayView(), role: 'host', activeQuestion: null, players: [], lineup: { bankGeneratedOn: '2026-01-01', rounds: [{ id: 'round1', type: 'single', questions: [] }, { id: 'round2', type: 'cart', questions: [] }, { id: 'round3', type: 'higher_lower', questions: [] }, { id: 'round4', type: 'showcase', questions: [] }], backups: [], tiebreakers: [] }, auditLog: [], history: [], legalCommands: [], ...patch }; }
export function question(stage: PublicActiveQuestion['stage']): PublicActiveQuestion {
  const teaser = { id: 'question-1', type: 'single' as const, roundId: 'round1' as const, questionNumber: 1, questionCount: 5, attempt: 1 as const, eligibleTeamIds: ['team-1'] };
  if (stage === 'preview') return { ...teaser, stage };
  const presented = { ...teaser, question: { id: teaser.id, type: 'single' as const, product }, presentationStep: 0 };
  if (stage === 'presenting') return { ...presented, stage };
  const locked = { ...presented, lockedTeamIds: [], timer: { status: 'running' as const, durationMs: 30_000, deadlineAt: TEST_NOW + 30_000 } };
  if (stage === 'bidding' || stage === 'closed') return { ...locked, stage };
  const answers = { ...locked, answers: [], allOver: false };
  if (stage === 'bids_revealed') return { ...answers, stage };
  const revealedPrices = { items: [], totalRevealed: true as const, actualTotalCents: 1000, higherLowerAnswer: null };
  if (stage === 'price_reveal') return { ...answers, stage, revealedPrices };
  return { ...answers, stage, revealedPrices, results: [] };
}
export class FakeSocket implements SessionSocket {
  connected = false;
  connectCount = 0;
  disconnectCount = 0;
  sent: { event: keyof ClientToServerEvents; args: unknown[] }[] = [];
  handlers = new Map<keyof SessionEvents, Set<SessionEvents[keyof SessionEvents]>>();
  on<E extends keyof SessionEvents>(event: E, listener: SessionEvents[E]) { const set = this.handlers.get(event) ?? new Set(); set.add(listener); this.handlers.set(event, set); }
  off<E extends keyof SessionEvents>(event: E, listener: SessionEvents[E]) { this.handlers.get(event)?.delete(listener); }
  emit<E extends keyof ClientToServerEvents>(event: E, ...args: Parameters<ClientToServerEvents[E]>) { this.sent.push({ event, args }); }
  serverEmit<E extends keyof SessionEvents>(event: E, ...args: Parameters<SessionEvents[E]>) { this.handlers.get(event)?.forEach(listener => (listener as (...args: Parameters<SessionEvents[E]>) => void)(...args)); }
  connect() { this.connectCount++; }
  establish() { this.connected = true; this.serverEmit('connect'); }
  disconnect() { this.connected = false; this.disconnectCount++; }
  drop() { this.connected = false; this.serverEmit('disconnect', 'transport close'); }
  get commands() { return this.sent.filter(item => item.event !== 'time:sync'); }
  acknowledge(index: number, ack: Ack<HostCommandData> = { ok: true }) { (this.commands[index]!.args[1] as (ack: Ack<HostCommandData>) => void)(ack); }
  sync(serverNow = TEST_NOW) { const last = this.sent.filter(item => item.event === 'time:sync').at(-1); (last!.args[0] as (time: number) => void)(serverNow); }
}
export function socketHarness() { const sockets: FakeSocket[] = []; const auths: HandshakeAuth[] = []; return { sockets, auths, factory: (auth: HandshakeAuth) => { auths.push(auth); const socket = new FakeSocket(); sockets.push(socket); return socket; } }; }
export function fakeFetch() {
  const requests: { url: string; init: RequestInit }[] = [];
  const responses: Response[] = [];
  const fetcher: typeof fetch = async (input, init) => { requests.push({ url: String(input), init: init ?? {} }); const response = responses.shift(); if (!response) throw new Error('No fake response'); return response; };
  return { requests, fetcher, respond: (body: unknown, status = 200) => { responses.push(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })); }, raw: (body: string, contentType = 'text/plain') => { responses.push(new Response(body, { headers: { 'Content-Type': contentType } })); } };
}
