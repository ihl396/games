import type { Cents } from './money';

export type TimerState =
  | { status: 'idle'; durationMs: number }
  | { status: 'running'; durationMs: number; deadlineAt: number }
  | { status: 'paused'; durationMs: number; remainingMs: number }
  | { status: 'expired'; durationMs: number };
export interface TeamQuestionResult {
  teamId: string;
  points: number;
  rank: number | null;
  outcome: 'exact' | 'qualifying' | 'over' | 'correct' | 'incorrect' | 'missing';
  /** Absolute miss for price bids, null for choice or missing bids. */
  differenceCents: Cents | null;
}
export interface LeaderboardEntry { teamId: string; totalPoints: number; rank: number }
export interface TiebreakEntry { teamId: string; rank: number; differenceCents: Cents | null }
export interface TiebreakResult {
  id: string; questionId: string; attempt: number; scoreRevision: number; place: 1 | 2 | 3; teamIds: string[];
  /** Relative competition ranks within the eligible group. Missing bids tie last. */
  entries: TiebreakEntry[]; completedAt: number;
}
export const AWARD_KEYS = ['biggest_spender', 'christmas_bargain_hunter', 'pricing_psychic', 'naughty_list', 'comeback_claus'] as const;
export type AwardKey = typeof AWARD_KEYS[number];
export interface Award {
  key: AwardKey; title: string; teamIds: string[];
  value: number; metric: 'cents' | 'count' | 'relative_error' | 'rank_gain';
}
export interface BidHighlight { teamId: string; questionId: string; productName: string; amountCents: Cents }
export interface GameStats {
  questionsPlayed: number; bidsPlaced: number; exactBids: number; overbids: number;
  /** Shared best values retain every tied team, in team creation order. */
  closestBids: BidHighlight[]; biggestOverbids: BidHighlight[];
  higherLower: { correct: number; submitted: number; possible: number; accuracy: number | null };
}
