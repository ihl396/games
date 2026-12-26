import type {
  BidValue, FinalStep, GameSettings, LeaderboardEntry, QuestionStage, ResolvedLineup, ResolvedQuestion,
  RoomPhase, RoundId, TeamColourKey, TeamIconKey, TeamQuestionResult, TimerState, TiebreakResult,
} from '../../../shared/src/index';

export interface TeamState {
  id: string; name: string; deletedAt: number | null; colour: TeamColourKey; icon: TeamIconKey; createdAt: number;
  /** Oldest membership first; promotion selects the first remaining member. */
  memberIds: string[]; captainId: string | null; totalPoints: number;
}
export interface PlayerState {
  id: string; name: string; removedAt: number | null; deviceId: string; tokenHash: string; joinedAt: number; teamJoinedAt: number | null;
  teamId: string | null; isBot: boolean;
  rejoin: { tokenHash: string; expiresAt: number } | null;
}
export interface LockedBid { teamId: string; playerId: string; value: BidValue; lockedAt: number }
export interface Suggestion { playerId: string; value: BidValue; updatedAt: number }
export interface AttemptState {
  number: 1 | 2; openedAt: number | null; closedAt: number | null;
  lockedBids: Record<string, LockedBid>;
  /** Private to the current members of the owning team. Never used by host projections. */
  suggestions: Record<string, Record<string, Suggestion>>;
  allOver: boolean;
}
export interface ActiveQuestion {
  questionId: string; stage: QuestionStage; attempt: 1 | 2;
  /** For showcase: 0 = first item, item count = whole package. For other types: always 0. */
  presentationStep: number;
  /** price.reveal begins multi-item reveal at zero; each revealNext shows an item, then the total. */
  revealProgress: { revealedItemCount: number; totalRevealed: boolean };
  timer: TimerState;
  currentAttempt: AttemptState;
  /** Full archived earlier attempts; only the current/final attempt may score. */
  earlierAttempts: AttemptState[];
  /** All current teams for regular questions, the tied subset for a tiebreaker. Frozen at question creation. */
  eligibleTeamIds: string[];
  tiebreakPlace: 1 | 2 | 3 | null;
}
export interface QuestionHistory {
  questionId: string; question: ResolvedQuestion; roundId: RoundId | null; eligibleTeamIds: string[];
  /** Includes final/current attempt; history is written on scoring or invalidation. */
  attempts: AttemptState[]; finalAttempt: 1 | 2;
  invalidated: boolean; invalidatedAt: number | null; completedAt: number;
  resultSetId: string | null; results: TeamQuestionResult[];
  /** Ranks immediately after this question scored, before subsequent manual adjustments. */
  leaderboardAfter: LeaderboardEntry[];
}
export interface ScoreEvent {
  id: string; teamId: string; points: number; createdAt: number; void: boolean; voidReason: string | null;
  source: { kind: 'question'; questionId: string; attempt: 1 | 2; resultSetId: string }
    | { kind: 'adjustment'; reason: string; commandId: string };
}
export interface AuditEntry {
  id: string; at: number; actor: { role: 'host'; sessionId: string } | { role: 'player'; playerId: string } | { role: 'system' };
  action: string; detail: string; commandId: string | null;
  target: { kind: 'room' } | { kind: 'question'; questionId: string } | { kind: 'team'; teamId: string } | { kind: 'player'; playerId: string };
}
export interface CommandReceipt {
  /** host:<sessionId> / player:<playerId> / system. Persisted receipts prevent replay after reconnect/restart. */
  actorKey: string; commandId: string; at: number;
  /** Stable serialization of the command lets the engine reject id reuse with a different payload. */
  fingerprint: string; data: { playerId?: string } | null;
}
/** Authoritative, JSON-serialisable data only. Socket ids, presence, raw credentials and timer handles live in runtime. */
export interface RoomState {
  schemaVersion: 1; roomCode: string; version: number; createdAt: number; updatedAt: number;
  /** Engine-owned: set with updatedAt to context.now on creation and every changed transition; unchanged transitions preserve both. Runtime saves synchronously after each change, and neither runtime nor persistence alters this timestamp. */
  lastSavedAt: number;
  /** One revision per question result set, manual adjustment, or invalidation. Tiebreaks store this revision to detect same-millisecond score changes. */
  scoreRevision: number;
  settings: GameSettings; registrationOpen: boolean; phase: RoomPhase;
  /** Removed entities remain as tombstones for historical bid/ledger references; exclude them from roster views. */
  teams: Record<string, TeamState>; players: Record<string, PlayerState>;
  lineup: ResolvedLineup;
  /** Original slot count, before invalidations. Older three-cart rooms omit this field. */
  cartSlots?: 3 | 5 | undefined;
  /** Null in lobby. Zero-based indices into the current (possibly shortened) official lineup; retained during tiebreaks. After invalidation/removal, activeQuestion=null and the cursor points to the next slot; game.next reuses that slot rather than incrementing again. */
  cursor: { roundIndex: number; questionIndex: number } | null;
  activeQuestion: ActiveQuestion | null;
  history: QuestionHistory[]; scoreLedger: ScoreEvent[]; tiebreakResults: TiebreakResult[];
  finalStep: FinalStep | null; auditLog: AuditEntry[]; commandReceipts: CommandReceipt[];
}
