import { vi } from 'vitest';
import type { Award, GameStats, HostCommand, ResolvedQuestion } from '../../../shared/src/index';
import type { ViewExtras, ViewsDependencies } from '../contracts/views';
import type { RoomState } from '../domain/room-state';
import { FIXTURE_NOW } from '../testing/context';

export const extras: ViewExtras = {
  presence: { 'player-1': true, 'player-5': false },
  joinUrl: 'http://192.0.2.10:3000/party/play/ABC234', serverNow: FIXTURE_NOW + 123,
  mediaBaseUrl: 'http://192.0.2.10:3000/party/media/',
};

export function dependencies(): ViewsDependencies {
  function unexpected(): never { throw new Error('A view must not score or rank a question'); }
  return {
    scoring: {
      scoreClosest: unexpected, scoreHigherLower: unexpected, rankTiebreak: unexpected, isAllOver: unexpected,
      totalPrice: items => items.reduce((total, item) => total + item.priceCents * item.quantity, 0),
      rankLeaderboard: ({ teams }) => teams.map((team, index) => ({ teamId: team.teamId, totalPoints: team.totalPoints, rank: index + 1 })),
    },
    awards: {
      computeAwards: (): Award[] => [{ key: 'pricing_psychic', title: 'Pricing Psychic', teamIds: ['team-1'], value: 7, metric: 'count' }],
      computeGameStats: (): GameStats => ({
        questionsPlayed: 17, bidsPlaced: 85, exactBids: 11, overbids: 11,
        closestBids: [{ teamId: 'team-1', questionId: 'test-question-single-1', productName: 'Test Widget single-1', amountCents: 0 }],
        biggestOverbids: [{ teamId: 'team-5', questionId: 'test-question-single-1', productName: 'Test Widget single-1', amountCents: 100 }],
        higherLower: { correct: 18, submitted: 30, possible: 36, accuracy: 0.6 },
      }),
    },
    getLegalHostCommandTypes: (): HostCommand['type'][] => ['display.reload'],
  };
}

export function trackedDependencies() {
  const result = dependencies();
  return {
    scoring: {
      scoreClosest: vi.fn(result.scoring.scoreClosest), scoreHigherLower: vi.fn(result.scoring.scoreHigherLower),
      rankTiebreak: vi.fn(result.scoring.rankTiebreak), isAllOver: vi.fn(result.scoring.isAllOver),
      totalPrice: vi.fn(result.scoring.totalPrice), rankLeaderboard: vi.fn(result.scoring.rankLeaderboard),
    },
    awards: { computeAwards: vi.fn(result.awards.computeAwards), computeGameStats: vi.fn(result.awards.computeGameStats) },
    getLegalHostCommandTypes: vi.fn(result.getLegalHostCommandTypes),
  };
}

export function allQuestions(state: RoomState): ResolvedQuestion[] {
  return [...state.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions), ...state.lineup.backups, ...state.lineup.tiebreakers];
}

export function questionItems(question: ResolvedQuestion) {
  return 'items' in question ? question.items : [{ product: question.product, quantity: 1 }];
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function poisonObjects(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  for (const child of Object.values(value)) poisonObjects(child);
  // Record containers (players, teams, bids, suggestions) accept arbitrary keys;
  // adding a scalar entry there corrupts their value type instead of adding a field.
  const hasScalarField = Object.values(value).some(child => child === null || typeof child !== 'object');
  if (!Array.isArray(value) && hasScalarField) Object.assign(value, { leakProbe: 'PRIVATE_OBJECT_PROPERTY_84265913' });
}
