import { DEFAULT_TEAM_NAMES, defaultGameSettings, TEAM_COLOUR_KEYS, TEAM_ICON_KEYS } from '../../../shared/src/index';
import type { BidValue, LeaderboardEntry, ResolvedLineup, ResolvedQuestion, TeamQuestionResult } from '../../../shared/src/index';
import { createFixtureBank } from '../../../shared/src/testing/index';
import type { ActiveQuestion, AttemptState, RoomState } from '../domain/room-state';
import { FIXTURE_NOW } from './context';

/** Fixture-only resolution; the production repository is deliberately still a stub. */
export function createFixtureLineup(): ResolvedLineup {
  const bank = createFixtureBank();
  const questions: ResolvedQuestion[] = bank.questions.map(question => {
    const find = (id: string) => structuredClone(bank.products.find(product => product.id === id)!);
    if ('items' in question) return { id: question.id, type: question.type, title: question.title, subtitle: question.subtitle, items: question.items.map(item => ({ product: find(item.productId), quantity: item.quantity })) };
    if (question.type === 'higher_lower') return { id: question.id, type: question.type, product: find(question.productId), proposedPriceCents: question.proposedPriceCents };
    return { id: question.id, type: question.type, product: find(question.productId) };
  });
  const officialIds = new Set(bank.lineup.rounds.flatMap(round => round.questionIds));
  const official = questions.filter(question => officialIds.has(question.id));
  return {
    bankGeneratedOn: bank.generatedOn,
    rounds: [
      { id: 'round1', type: 'single', questions: official.filter((q): q is Extract<ResolvedQuestion, { type: 'single' }> => q.type === 'single') },
      { id: 'round2', type: 'cart', questions: official.filter((q): q is Extract<ResolvedQuestion, { type: 'cart' }> => q.type === 'cart') },
      { id: 'round3', type: 'higher_lower', questions: official.filter((q): q is Extract<ResolvedQuestion, { type: 'higher_lower' }> => q.type === 'higher_lower') },
      { id: 'round4', type: 'showcase', questions: official.filter((q): q is Extract<ResolvedQuestion, { type: 'showcase' }> => q.type === 'showcase') },
    ],
    backups: questions.filter((q): q is Exclude<ResolvedQuestion, { type: 'tiebreaker' }> => q.type !== 'tiebreaker' && bank.lineup.backups.includes(q.id)),
    tiebreakers: questions.filter((q): q is Extract<ResolvedQuestion, { type: 'tiebreaker' }> => q.type === 'tiebreaker'),
  };
}
export function createLobbyFixture(): RoomState {
  const state: RoomState = {
    schemaVersion: 1, roomCode: 'ABC234', version: 28, createdAt: FIXTURE_NOW - 5000, updatedAt: FIXTURE_NOW, lastSavedAt: FIXTURE_NOW,
    scoreRevision: 0, settings: defaultGameSettings(), registrationOpen: true, phase: 'lobby', teams: {}, players: {}, lineup: createFixtureLineup(),
    cursor: null, activeQuestion: null, history: [], scoreLedger: [], tiebreakResults: [], finalStep: null, auditLog: [], commandReceipts: [],
  };
  let playerNumber = 0;
  [4, 4, 4, 4, 3, 3].forEach((size, teamIndex) => {
    const teamId = `team-${teamIndex + 1}`;
    const memberIds = Array.from({ length: size }, () => {
      const n = ++playerNumber;
      const id = `player-${n}`;
      state.players[id] = { id, name: `Test Guest ${n}`, removedAt: null, deviceId: `fixture-device-${n}`, tokenHash: n.toString(16).padStart(64, '0'), joinedAt: FIXTURE_NOW - 1000 + n, teamJoinedAt: FIXTURE_NOW - 1000 + n, teamId, isBot: false, rejoin: null };
      return id;
    });
    state.teams[teamId] = { id: teamId, name: DEFAULT_TEAM_NAMES[teamIndex]!, deletedAt: null, colour: TEAM_COLOUR_KEYS[teamIndex]!, icon: TEAM_ICON_KEYS[teamIndex]!, createdAt: FIXTURE_NOW - 2000 + teamIndex, memberIds, captainId: memberIds[0]!, totalPoints: 0 };
  });
  return state;
}
function emptyAttempt(number: 1 | 2 = 1): AttemptState {
  return { number, openedAt: FIXTURE_NOW - 500, closedAt: null, lockedBids: {}, suggestions: {}, allOver: false };
}
function activeFor(state: RoomState, question: ResolvedQuestion): ActiveQuestion {
  return {
    questionId: question.id, stage: 'bidding', attempt: 1, presentationStep: question.type === 'showcase' ? question.items.length : 0,
    revealProgress: { revealedItemCount: 0, totalRevealed: false }, timer: { status: 'running', durationMs: 30_000, deadlineAt: FIXTURE_NOW + 29_500 },
    currentAttempt: emptyAttempt(), earlierAttempts: [], eligibleTeamIds: Object.keys(state.teams), tiebreakPlace: null,
  };
}
function lock(state: RoomState, attempt: AttemptState, teamId: string, value: BidValue): void {
  attempt.lockedBids[teamId] = { teamId, playerId: state.teams[teamId]!.captainId!, value, lockedAt: FIXTURE_NOW - 100 };
}
export function createBiddingFixture(): RoomState {
  const state = createLobbyFixture();
  state.phase = 'question'; state.registrationOpen = false; state.cursor = { roundIndex: 0, questionIndex: 0 };
  const active = activeFor(state, state.lineup.rounds[0].questions[0]!);
  lock(state, active.currentAttempt, 'team-1', { kind: 'price', amountCents: 900 });
  lock(state, active.currentAttempt, 'team-2', { kind: 'price', amountCents: 1100 });
  active.currentAttempt.suggestions['team-1'] = { 'player-2': { playerId: 'player-2', value: { kind: 'price', amountCents: 1000 }, updatedAt: FIXTURE_NOW - 50 } };
  active.currentAttempt.suggestions['team-3'] = { 'player-10': { playerId: 'player-10', value: { kind: 'price', amountCents: 800 }, updatedAt: FIXTURE_NOW - 40 } };
  state.activeQuestion = active;
  return state;
}
export function createAllOverFixture(): RoomState {
  const state = createBiddingFixture();
  const active = state.activeQuestion!;
  active.stage = 'closed'; active.timer = { status: 'expired', durationMs: 30_000 }; active.currentAttempt.closedAt = FIXTURE_NOW;
  lock(state, active.currentAttempt, 'team-1', { kind: 'price', amountCents: 2000 });
  lock(state, active.currentAttempt, 'team-2', { kind: 'price', amountCents: 3000 });
  active.currentAttempt.allOver = true;
  return state;
}
export function createCartRevealFixture(): RoomState {
  const state = createLobbyFixture();
  state.lineup.rounds[0].questions.forEach((question, index) => appendKnownResult(state, question, 0, index));
  state.phase = 'question'; state.registrationOpen = false; state.cursor = { roundIndex: 1, questionIndex: 0 };
  const active = activeFor(state, state.lineup.rounds[1].questions[0]!);
  active.stage = 'price_reveal'; active.timer = { status: 'expired', durationMs: 45_000 }; active.currentAttempt.closedAt = FIXTURE_NOW;
  active.revealProgress = { revealedItemCount: 1, totalRevealed: false };
  lock(state, active.currentAttempt, 'team-1', { kind: 'price', amountCents: 4000 });
  lock(state, active.currentAttempt, 'team-2', { kind: 'price', amountCents: 5000 });
  state.activeQuestion = active;
  return state;
}
/** Hand-specified expected outcomes, not a scorer: price pattern is exact, second, tied thirds, over, missing. */
function appendKnownResult(state: RoomState, question: ResolvedQuestion, roundIndex: number, questionIndex: number, rebid = false): void {
  const active = activeFor(state, question);
  const total = 'items' in question ? question.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0) : question.product.priceCents;
  if (rebid) {
    const prior = emptyAttempt(); prior.closedAt = FIXTURE_NOW - 300; prior.allOver = true;
    lock(state, prior, 'team-1', { kind: 'price', amountCents: total + 1000 }); prior.lockedBids['team-1']!.lockedAt = FIXTURE_NOW - 400;
    active.earlierAttempts = [prior]; active.attempt = 2; active.currentAttempt = emptyAttempt(2); active.currentAttempt.openedAt = FIXTURE_NOW - 200;
  }
  let results: TeamQuestionResult[];
  if (question.type === 'higher_lower') {
    const correct = question.product.priceCents > question.proposedPriceCents ? 'higher' : 'lower';
    for (const [index, teamId] of Object.keys(state.teams).entries()) if (index < 5) lock(state, active.currentAttempt, teamId, { kind: 'choice', choice: [0, 2, 3].includes(index) ? correct : correct === 'higher' ? 'lower' : 'higher' });
    results = Object.keys(state.teams).map((teamId, index) => ({ teamId, points: [0, 2, 3].includes(index) ? 50 : 0, rank: null, outcome: index === 5 ? 'missing' : [0, 2, 3].includes(index) ? 'correct' : 'incorrect', differenceCents: null }));
  } else {
    const values = [total, total - 100, total - 200, total - 200, total + 100];
    Object.keys(state.teams).slice(0, 5).forEach((teamId, index) => lock(state, active.currentAttempt, teamId, { kind: 'price', amountCents: values[index]! }));
    const points = question.type === 'showcase' ? [600, 180, 90, 90, 0, 0] : [200, 60, 30, 30, 0, 0];
    results = Object.keys(state.teams).map((teamId, index) => ({ teamId, points: points[index]!, rank: [1, 2, 3, 3, null, null][index]!, outcome: index === 0 ? 'exact' : index === 4 ? 'over' : index === 5 ? 'missing' : 'qualifying', differenceCents: [0, 100, 200, 200, 100, null][index]! }));
  }
  active.stage = 'results'; active.currentAttempt.closedAt = FIXTURE_NOW; active.timer = { status: 'expired', durationMs: 30_000 };
  active.revealProgress = { revealedItemCount: 'items' in question ? question.items.length : 1, totalRevealed: true };
  state.phase = 'question'; state.registrationOpen = false; state.cursor = { roundIndex, questionIndex }; state.activeQuestion = active;
  const resultSetId = `result-${question.id}`;
  state.scoreRevision++;
  for (const result of results) {
    state.scoreLedger.push({ id: `score-${question.id}-${result.teamId}`, teamId: result.teamId, points: result.points, createdAt: FIXTURE_NOW, void: false, voidReason: null, source: { kind: 'question', questionId: question.id, attempt: active.attempt, resultSetId } });
    state.teams[result.teamId]!.totalPoints += result.points;
  }
  // In the last two choice questions the tied teams temporarily pass team 2.
  const leaderboardAfter: LeaderboardEntry[] = Object.keys(state.teams).map((teamId, index) => ({ teamId, totalPoints: state.teams[teamId]!.totalPoints, rank: (roundIndex === 2 && questionIndex >= 4 ? [1, 4, 2, 2, 5, 5] : [1, 2, 3, 3, 5, 5])[index]! }));
  state.history.push({ questionId: question.id, question: structuredClone(question), roundId: state.lineup.rounds[roundIndex]!.id, eligibleTeamIds: [...active.eligibleTeamIds], attempts: structuredClone([...active.earlierAttempts, active.currentAttempt]), finalAttempt: active.attempt, invalidated: false, invalidatedAt: null, completedAt: FIXTURE_NOW, resultSetId, results, leaderboardAfter });
}
export function createResultsFixture(): RoomState {
  const state = createLobbyFixture();
  appendKnownResult(state, state.lineup.rounds[0].questions[0]!, 0, 0);
  return state;
}
function createScoredGame(): RoomState {
  const state = createLobbyFixture();
  state.lineup.rounds.forEach((round, roundIndex) => round.questions.forEach((question, index) => appendKnownResult(state, question, roundIndex, index, roundIndex === 0 && index === 1)));
  return state;
}
export function createTiebreakFixture(): RoomState {
  const state = createScoredGame();
  const active = activeFor(state, state.lineup.tiebreakers[0]!);
  active.eligibleTeamIds = ['team-3', 'team-4']; active.tiebreakPlace = 3;
  lock(state, active.currentAttempt, 'team-3', { kind: 'price', amountCents: state.lineup.tiebreakers[0]!.product.priceCents + 100 });
  state.activeQuestion = active;
  return state;
}
export function createFinishedFixture(): RoomState {
  const state = createTiebreakFixture();
  const active = state.activeQuestion!;
  const question = state.lineup.tiebreakers[0]!;
  lock(state, active.currentAttempt, 'team-4', { kind: 'price', amountCents: question.product.priceCents - 200 });
  active.currentAttempt.closedAt = FIXTURE_NOW;
  active.stage = 'results'; active.timer = { status: 'expired', durationMs: 20_000 }; active.revealProgress = { revealedItemCount: 1, totalRevealed: true };
  state.history.push({ questionId: question.id, question: structuredClone(question), roundId: null, eligibleTeamIds: [...active.eligibleTeamIds], attempts: [structuredClone(active.currentAttempt)], finalAttempt: 1, invalidated: false, invalidatedAt: null, completedAt: FIXTURE_NOW, resultSetId: null, results: [], leaderboardAfter: Object.keys(state.teams).map((teamId, index) => ({ teamId, totalPoints: state.teams[teamId]!.totalPoints, rank: [1, 2, 3, 4, 5, 5][index]! })) });
  state.tiebreakResults = [{ id: 'tiebreak-result-1', questionId: question.id, attempt: 1, scoreRevision: state.scoreRevision, place: 3, teamIds: ['team-3', 'team-4'], entries: [{ teamId: 'team-3', rank: 1, differenceCents: 100 }, { teamId: 'team-4', rank: 2, differenceCents: 200 }], completedAt: FIXTURE_NOW }];
  state.phase = 'ended'; state.finalStep = 'standings';
  return state;
}
export function createInvalidatedFixture(): RoomState {
  const state = createResultsFixture();
  const history = state.history[0]!;
  history.invalidated = true; history.invalidatedAt = FIXTURE_NOW; state.scoreRevision++;
  for (const event of state.scoreLedger) { event.void = true; event.voidReason = 'Fictional fixture question withdrawn'; }
  for (const team of Object.values(state.teams)) team.totalPoints = 0;
  state.lineup.rounds[0].questions.shift();
  state.activeQuestion = null; state.phase = 'leaderboard';
  state.auditLog.push({ id: 'audit-invalidation', at: FIXTURE_NOW, actor: { role: 'host', sessionId: 'fixture-host' }, action: 'question.invalidate', detail: 'Fictional fixture question withdrawn', commandId: 'invalidate-fixture', target: { kind: 'question', questionId: history.questionId } });
  return state;
}
export const ROOM_FIXTURE_FACTORIES = {
  lobby: createLobbyFixture, bidding: createBiddingFixture, allOver: createAllOverFixture,
  cartReveal: createCartRevealFixture, results: createResultsFixture, tiebreak: createTiebreakFixture, finished: createFinishedFixture, invalidated: createInvalidatedFixture,
} as const;
