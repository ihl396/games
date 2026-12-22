import type { BidValue } from './commands';
import type { Product, ProductCategory, QuestionType, ResolvedLineup, ResolvedQuestion } from './content';
import type { FinalStep, RoomPhase, RoundId, TeamColourKey, TeamIconKey } from './constants';
import type { GameSettings } from './settings';
import type { Award, GameStats, LeaderboardEntry, TeamQuestionResult, TimerState, TiebreakResult } from './results';

/** Deliberately a positive allowlist. No model, source, price note or price is representable here. */
export interface PublicProduct {
  id: string; name: string; brand: string; description: string; packageSize: string; specs: string[];
  category: ProductCategory; retailer: string; membershipPricing: boolean; imageUrl: string;
}
export type PublicQuestion =
  | { id: string; type: 'single' | 'tiebreaker'; product: PublicProduct }
  | { id: string; type: 'higher_lower'; product: PublicProduct; proposedPriceCents: number }
  | { id: string; type: 'cart' | 'showcase'; title: string; subtitle: string | null; items: { product: PublicProduct; quantity: number }[] };
export interface PublicPlayer { id: string; name: string; teamId: string | null; isBot: boolean }
export interface PublicTeam {
  id: string; name: string; colour: TeamColourKey; icon: TeamIconKey;
  memberIds: string[]; captainId: string | null; totalPoints: number;
}
export interface LockedAnswer { teamId: string; value: BidValue }
export interface SuggestionView { playerId: string; value: BidValue; updatedAt: number }
export interface QuestionTeaser {
  id: string; type: QuestionType; roundId: RoundId | null; questionNumber: number; questionCount: number;
  attempt: 1 | 2; eligibleTeamIds: string[];
}
export type RevealedPrices = {
  /** Only revealed items. Unit price is separate from quantity and subtotal. */
  items: { productId: string; unitPriceCents: number; quantity: number; subtotalCents: number }[];
} & ({ totalRevealed: false } | { totalRevealed: true; actualTotalCents: number; higherLowerAnswer: 'higher' | 'lower' | null });
type PublicPresented = QuestionTeaser & { question: PublicQuestion; presentationStep: number };
type PublicLocked = PublicPresented & { lockedTeamIds: string[]; timer: TimerState };
type PublicAnswers = PublicLocked & { answers: LockedAnswer[]; allOver: boolean };
/** Preview has no product; early stages have no answer/price fields. Revealed prices only exist at the last two stages. */
export type PublicActiveQuestion =
  | (QuestionTeaser & { stage: 'preview' })
  | (PublicPresented & { stage: 'presenting' })
  | (PublicLocked & { stage: 'bidding' | 'closed' })
  | (PublicAnswers & { stage: 'bids_revealed' })
  | (PublicAnswers & { stage: 'price_reveal'; revealedPrices: RevealedPrices })
  | (PublicAnswers & { stage: 'results'; revealedPrices: RevealedPrices & { totalRevealed: true }; results: TeamQuestionResult[] });
export interface SnapshotBase {
  roomCode: string; version: number; serverNow: number; phase: RoomPhase; registrationOpen: boolean;
  settings: GameSettings; teams: PublicTeam[]; players: PublicPlayer[]; leaderboard: LeaderboardEntry[];
  round: { id: RoundId; name: string; number: number } | null;
  joinUrl: string; final: { step: FinalStep; awards: Award[]; stats: GameStats } | null;
  tiebreakResults: TiebreakResult[];
}
export interface DisplayView extends SnapshotBase { role: 'display'; activeQuestion: PublicActiveQuestion | null }
export interface PlayerView extends SnapshotBase {
  role: 'player'; playerId: string; activeQuestion: PublicActiveQuestion | null;
  ownTeam: { teamId: string; lockedBid: BidValue | null; suggestions: SuggestionView[]; canClaimCaptain: boolean } | null;
}
export interface HostPlayer extends PublicPlayer { connected: boolean; joinedAt: number; hasSession: boolean; rejoinExpiresAt: number | null }
export interface AuditView { id: string; at: number; actor: string; action: string; detail: string }
export interface HostActiveQuestion extends QuestionTeaser {
  stage: import('./constants').QuestionStage; question: ResolvedQuestion;
  presentationStep: number; revealProgress: { revealedItemCount: number; totalRevealed: boolean };
  timer: TimerState; lockedBids: LockedAnswer[];
  /** null before closed; host never receives suggestions. */
  allOver: boolean | null; actualTotalCents: number; higherLowerAnswer: 'higher' | 'lower' | null;
  results: TeamQuestionResult[] | null;
}
export interface HostView extends Omit<SnapshotBase, 'players'> {
  role: 'host'; players: HostPlayer[]; activeQuestion: HostActiveQuestion | null;
  lineup: ResolvedLineup; auditLog: AuditView[];
  history: { question: ResolvedQuestion; invalidated: boolean; attempts: { attempt: 1 | 2; bids: LockedAnswer[]; allOver: boolean }[]; results: TeamQuestionResult[] | null }[];
  /** Supplied by the engine's sole legality query: listed iff well-formed commands of this type avoid INVALID_STATE here, excluding payload-specific refusals. */
  legalCommands: import('./commands').HostCommand['type'][];
}
export type RoomView = HostView | DisplayView | PlayerView;
/** Useful for compile-time checks without reusing the sensitive Product object in public payloads. */
export type PrivateProductFields = Exclude<keyof Product, keyof PublicProduct>;
