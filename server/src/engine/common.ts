import type { AppError, ErrorCode, Notice, ResolvedQuestion, RoomNoticePayload } from '../../../shared/src/index';
import type { EngineContext, TransitionResult } from '../contracts/engine';
import type { Scoring, SubmittedPrice } from '../contracts/scoring';
import type { ActiveQuestion, AttemptState, AuditEntry, RoomState } from '../domain/room-state';

export class Refusal extends Error {
  constructor(readonly code: ErrorCode, message: string) { super(message); }
}
export function requireRule(condition: unknown, code: ErrorCode, message: string): asserts condition {
  if (!condition) throw new Refusal(code, message);
}
export function attempt(number: 1 | 2 = 1): AttemptState {
  return { number, openedAt: null, closedAt: null, lockedBids: {}, suggestions: {}, allOver: false };
}
export function questions(state: Readonly<RoomState>): ResolvedQuestion[] {
  return [...state.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions), ...state.lineup.backups, ...state.lineup.tiebreakers];
}
export function currentQuestion(state: Readonly<RoomState>): ResolvedQuestion {
  const id = state.activeQuestion?.questionId;
  const question = questions(state).find(question => question.id === id) ?? state.history.find(history => history.questionId === id)?.question;
  requireRule(question, 'INVALID_STATE', 'There is no current question.');
  return question;
}
export function liveTeams(state: Readonly<RoomState>) { return Object.values(state.teams).filter(team => team.deletedAt === null); }
export function requireTiebreakPlace(state: RoomState): void {
  const active = state.activeQuestion;
  if (!active?.tiebreakPlace) return;
  const total = state.teams[active.eligibleTeamIds[0]!]!.totalPoints;
  const ahead = liveTeams(state).filter(team => team.totalPoints > total).length;
  const tied = liveTeams(state).filter(team => team.totalPoints === total).length;
  requireRule(ahead < active.tiebreakPlace && active.tiebreakPlace <= ahead + tied, 'CONFLICT', 'This roster change would move the active tiebreak out of its prize place.');
}
export function getTeam(state: RoomState, id: string) {
  const team = Object.hasOwn(state.teams, id) ? state.teams[id] : undefined;
  requireRule(team && team.deletedAt === null, 'NOT_FOUND', 'Team not found.');
  return team;
}
export function getPlayer(state: RoomState, id: string) {
  const player = Object.hasOwn(state.players, id) ? state.players[id] : undefined;
  requireRule(player && player.removedAt === null, 'NOT_FOUND', 'Player not found.');
  return player;
}
export function actualPrice(question: ResolvedQuestion, scoring: Scoring): number {
  return 'items' in question ? scoring.totalPrice(question.items.map(item => ({ priceCents: item.product.priceCents, quantity: item.quantity }))) : question.product.priceCents;
}
export function priceBids(active: ActiveQuestion): SubmittedPrice[] {
  return Object.values(active.currentAttempt.lockedBids).flatMap(bid => bid.value.kind === 'price' ? [{ teamId: bid.teamId, amountCents: bid.value.amountCents }] : []);
}
export function leaderboard(state: Readonly<RoomState>, scoring: Scoring) {
  return scoring.rankLeaderboard({ teams: liveTeams(state).map(team => ({ teamId: team.id, totalPoints: team.totalPoints })), tiebreakResults: state.tiebreakResults });
}
export function reviseScores(state: RoomState): void {
  state.scoreRevision++;
  state.tiebreakResults = [];
  for (const team of Object.values(state.teams)) {
    team.totalPoints = state.scoreLedger.filter(event => event.teamId === team.id && !event.void).reduce((sum, event) => {
      const total = sum + event.points;
      requireRule(Number.isSafeInteger(total), 'BAD_REQUEST', 'Score total exceeds the safe integer range.');
      return total;
    }, 0);
  }
}
export interface Transition {
  state: RoomState; context: EngineContext; notices: Notice[]; scoring: Scoring;
  actor: AuditEntry['actor']; commandId: string | null;
}
export function notice(tx: Transition, event: RoomNoticePayload): void {
  tx.notices.push({ id: tx.context.nextId('notice'), at: tx.context.now, audience: { kind: 'room' }, event });
}
export function questionNotice(tx: Transition, type: 'question.presented' | 'bidding.opened' | 'bidding.closed' | 'bids.revealed' | 'price.revealed' | 'scores.updated'): void {
  const active = tx.state.activeQuestion!;
  notice(tx, { type, questionId: active.questionId, attempt: active.attempt });
}
export function audit(tx: Transition, action: string, detail: string, target: AuditEntry['target'] = { kind: 'room' }): void {
  tx.state.auditLog.push({ id: tx.context.nextId('audit'), at: tx.context.now, actor: tx.actor, action, detail, commandId: tx.commandId, target });
}
/** Key order and explicit optional undefined do not change a command's identity. */
export function fingerprint(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(fingerprint).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.entries(value).filter(([, child]) => child !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => `${JSON.stringify(key)}:${fingerprint(child)}`).join(',')}}`;
  return JSON.stringify(value);
}
export function guarded<T>(operation: () => TransitionResult<T>): TransitionResult<T> {
  try { return operation(); } catch (error) {
    if (error instanceof Refusal) { const appError: AppError = { code: error.code, message: error.message }; return { ok: false, error: appError }; }
    throw error;
  }
}
