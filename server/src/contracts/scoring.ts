import type { Cents, ChoiceBid, LeaderboardEntry, PlacementScoring, TeamQuestionResult, TiebreakEntry, TiebreakResult } from '../../../shared/src/index';

export interface SubmittedPrice { teamId: string; amountCents: Cents }
export interface SubmittedChoice { teamId: string; choice: ChoiceBid['choice'] }
export interface ClosestInput { teamIds: readonly string[]; bids: readonly SubmittedPrice[]; actualCents: Cents; rules: PlacementScoring }
export interface HigherLowerInput { teamIds: readonly string[]; bids: readonly SubmittedChoice[]; actualCents: Cents; proposedPriceCents: Cents; correctPoints: number }
export interface TiebreakInput { teamIds: readonly string[]; bids: readonly SubmittedPrice[]; actualCents: Cents }
export interface LeaderboardInput { teams: readonly { teamId: string; totalPoints: number }[]; tiebreakResults: readonly TiebreakResult[] }
/** All functions are pure. Inputs have distinct, known team ids and valid integer cents. Do not mutate arrays or rules. */
export interface Scoring {
  /** One result per teamId, in input order (including missing bids). Competition rank; exact replaces placement; over/missing rank=null. */
  scoreClosest(input: ClosestInput): TeamQuestionResult[];
  /** rank=null and differenceCents=null for every choice result. actual must differ from proposed. */
  scoreHigherLower(input: HigherLowerInput): TeamQuestionResult[];
  /** Sorted by miss ascending, then teamIds input order. Relative competition ranks, missing bids tied last with difference=null. */
  rankTiebreak(input: TiebreakInput): TiebreakEntry[];
  /** False for zero submissions. Only price questions use this function. */
  isAllOver(bids: readonly SubmittedPrice[], actualCents: Cents): boolean;
  /** Σ priceCents × quantity; reject unsafe totals rather than rounding. Used for both cart and showcase. */
  totalPrice(items: readonly { priceCents: Cents; quantity: number }[]): Cents;
  /** Descending points. Apply chronological tiebreak results only within still-tied subgroups; preserve earlier separations. Remaining ties share competition rank. Stable input order. */
  rankLeaderboard(input: LeaderboardInput): LeaderboardEntry[];
}
export type ScoringFactory = () => Scoring;
