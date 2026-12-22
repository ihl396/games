import type { Award, GameStats } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';

export interface Awards {
  /** Scored, non-invalidated price questions, final attempts only; shared winners, omit zero-valued awards. Psychic uses exact count first, else the minimum relative error. Comeback uses leaderboard snapshots after ALL scored questions, including higher/lower. */
  computeAwards(state: Readonly<RoomState>): Award[];
  /** questionsPlayed includes higher/lower, excludes tiebreakers and invalidations. bidsPlaced includes final-attempt submissions of those questions. higherLower.accuracy=correct/submitted, or null when submitted=0. Highlights use absolute miss and include every tied team. */
  computeGameStats(state: Readonly<RoomState>): GameStats;
}
export type AwardsFactory = () => Awards;
