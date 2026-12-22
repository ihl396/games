import { describe, expect, it } from 'vitest';
import type { BidValue, ResolvedQuestion, TeamQuestionResult } from '../../../shared/src/index';
import { createFixtureBank } from '../../../shared/src/testing/index';
import { assertRoomStateInvariants } from '../domain/invariants';
import type { AttemptState, QuestionHistory, RoomState } from '../domain/room-state';
import { FIXTURE_NOW } from '../testing/context';
import { createFinishedFixture, createLobbyFixture, ROOM_FIXTURE_FACTORIES } from '../testing/fixtures';
import { computeAwards, computeGameStats, createAwards } from './index';

type InputBid = number | 'higher' | 'lower' | null;

function room(count = 3): RoomState {
  const state = createLobbyFixture();
  for (const team of Object.values(state.teams).slice(count)) {
    for (const playerId of team.memberIds) delete state.players[playerId];
    delete state.teams[team.id];
  }
  state.phase = 'leaderboard';
  state.cursor = { roundIndex: 0, questionIndex: 0 };
  for (const round of state.lineup.rounds) round.questions = [];
  // These histories isolate bid metrics from scoring. Zero-point scoring is a valid setting.
  state.settings.scoring = { standard: { exact: 0, places: [0, 0, 0] }, showcase: { exact: 0, places: [0, 0, 0] }, higherLowerCorrect: 0 };
  assertRoomStateInvariants(state);
  return state;
}

function question(type: ResolvedQuestion['type'], id: string, actual: number, proposed = actual + 1): ResolvedQuestion {
  const product = { ...createFixtureBank().products[0]!, id: `product-${id}`, name: `Product ${id}`, priceCents: actual };
  if (type === 'cart' || type === 'showcase') return {
    id, type, title: `Bundle ${id}`, subtitle: null,
    items: [
      { product: { ...product, priceCents: actual / 4 }, quantity: 2 },
      { product: { ...product, id: `${product.id}-second`, priceCents: actual / 2 }, quantity: 1 },
    ],
  };
  if (type === 'higher_lower') return { id, type, product, proposedPriceCents: proposed };
  return { id, type, product };
}

function append(state: RoomState, q: ResolvedQuestion, bids: InputBid[], earlier?: InputBid[], eligible = Object.keys(state.teams)): QuestionHistory {
  const actual = 'items' in q ? q.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0) : q.product.priceCents;
  function attempt(number: 1 | 2, inputs: InputBid[]): AttemptState {
    const result: AttemptState = { number, openedAt: FIXTURE_NOW - 10, closedAt: FIXTURE_NOW, lockedBids: {}, suggestions: {}, allOver: false };
    inputs.forEach((input, index) => {
      if (input === null) return;
      const teamId = eligible[index]!;
      const value: BidValue = typeof input === 'number' ? { kind: 'price', amountCents: input } : { kind: 'choice', choice: input };
      result.lockedBids[teamId] = { teamId, playerId: state.teams[teamId]!.captainId!, value, lockedAt: FIXTURE_NOW };
    });
    result.allOver = q.type !== 'higher_lower' && q.type !== 'tiebreaker' && inputs.some(input => input !== null) && inputs.every(input => input === null || (typeof input === 'number' && input > actual));
    return result;
  }
  const finalAttempt = earlier ? 2 : 1;
  const final = attempt(finalAttempt, bids);
  const results: TeamQuestionResult[] = q.type === 'tiebreaker' ? [] : eligible.map((teamId, index) => {
    const bid = bids[index] ?? null;
    const correct = q.type === 'higher_lower' ? (actual > q.proposedPriceCents ? 'higher' : 'lower') : null;
    return {
      teamId, points: 0,
      rank: typeof bid === 'number' && bid <= actual ? 1 + bids.filter(other => typeof other === 'number' && other <= actual && other > bid).length : null,
      outcome: bid === null ? 'missing' : typeof bid !== 'number' ? bid === correct ? 'correct' : 'incorrect' : bid === actual ? 'exact' : bid < actual ? 'qualifying' : 'over',
      differenceCents: typeof bid === 'number' ? Math.abs(bid - actual) : null,
    };
  });
  const roundId = q.type === 'single' ? 'round1' : q.type === 'cart' ? 'round2' : q.type === 'higher_lower' ? 'round3' : q.type === 'showcase' ? 'round4' : null;
  const history: QuestionHistory = {
    questionId: q.id, question: q, roundId, eligibleTeamIds: eligible, attempts: earlier ? [attempt(1, earlier), final] : [final], finalAttempt,
    invalidated: false, invalidatedAt: null, completedAt: FIXTURE_NOW,
    resultSetId: q.type === 'tiebreaker' ? null : `result-${q.id}`, results,
    leaderboardAfter: Object.values(state.teams).filter(team => team.deletedAt === null).map(team => ({
      teamId: team.id, totalPoints: team.totalPoints,
      rank: 1 + Object.values(state.teams).filter(other => other.deletedAt === null && other.totalPoints > team.totalPoints).length,
    })),
  };
  state.history.push(history);
  if (history.resultSetId !== null) {
    state.scoreRevision++;
    for (const result of results) state.scoreLedger.push({
      id: `score-${q.id}-${result.teamId}`, teamId: result.teamId, points: 0, createdAt: FIXTURE_NOW, void: false, voidReason: null,
      source: { kind: 'question', questionId: q.id, attempt: finalAttempt, resultSetId: history.resultSetId },
    });
  }
  switch (q.type) {
    case 'single': state.lineup.rounds[0].questions.push(q); break;
    case 'cart': state.lineup.rounds[1].questions.push(q); break;
    case 'higher_lower': state.lineup.rounds[2].questions.push(q); break;
    case 'showcase': state.lineup.rounds[3].questions.push(q); break;
    case 'tiebreaker': state.lineup.tiebreakers.push(q); break;
  }
  state.tiebreakResults = [];
  assertRoomStateInvariants(state);
  return history;
}

function adjust(state: RoomState, teamId: string, points: number, voided = false): void {
  const commandId = `adjust-${state.scoreRevision}`;
  state.scoreLedger.push({ id: commandId, teamId, points, createdAt: FIXTURE_NOW, void: voided, voidReason: voided ? 'Withdrawn correction' : null, source: { kind: 'adjustment', reason: 'Test correction', commandId } });
  state.auditLog.push({ id: `audit-${commandId}`, at: FIXTURE_NOW, actor: { role: 'host', sessionId: 'test-host' }, action: 'score.adjust', detail: 'Test correction', commandId, target: { kind: 'team', teamId } });
  if (!voided) state.teams[teamId]!.totalPoints += points;
  state.scoreRevision++;
  state.tiebreakResults = [];
  assertRoomStateInvariants(state);
}

function invalidate(state: RoomState, history: QuestionHistory): void {
  history.invalidated = true;
  history.invalidatedAt = FIXTURE_NOW;
  for (const event of state.scoreLedger) if (event.source.kind === 'question' && event.source.questionId === history.questionId && !event.void) {
    event.void = true; event.voidReason = 'Withdrawn question'; state.teams[event.teamId]!.totalPoints -= event.points;
  }
  state.auditLog.push({ id: `invalidate-${history.questionId}`, at: FIXTURE_NOW, actor: { role: 'host', sessionId: 'test-host' }, action: 'question.invalidate', detail: 'Withdrawn question', commandId: null, target: { kind: 'question', questionId: history.questionId } });
  state.scoreRevision++;
  state.tiebreakResults = [];
  assertRoomStateInvariants(state);
}

function freeze(value: unknown): void {
  if (value !== null && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
}

function evaluate(state: RoomState) {
  assertRoomStateInvariants(state);
  const frozen = structuredClone(state);
  freeze(frozen);
  const awards = createAwards();
  const result = { awards: awards.computeAwards(frozen), stats: awards.computeGameStats(frozen) };
  expect(result).toEqual({ awards: computeAwards(frozen), stats: computeGameStats(frozen) });
  expect(frozen).toEqual(state);
  return result;
}

const emptyStats = { questionsPlayed: 0, bidsPlaced: 0, exactBids: 0, overbids: 0, closestBids: [], biggestOverbids: [], higherLower: { correct: 0, submitted: 0, possible: 0, accuracy: null } };

describe('price awards', () => {
  it('counts single, cart totals with quantities, and showcase totals; exact bids qualify even when scoring awards zero points', () => {
    const state = room(4);
    append(state, question('single', 'single', 1000), [1100, 900, 1000, 1000]);
    append(state, question('cart', 'cart', 2000), [2400, 1800, 2000, 2000]);
    append(state, question('showcase', 'showcase', 4000), [4400, 3600, 4500, 4500]);
    expect(evaluate(state).awards).toEqual([
      { key: 'biggest_spender', title: 'Biggest Spender', teamIds: ['team-1'], value: 900, metric: 'cents' },
      { key: 'christmas_bargain_hunter', title: 'Christmas Bargain Hunter', teamIds: ['team-2'], value: 3, metric: 'count' },
      { key: 'pricing_psychic', title: 'Pricing Psychic', teamIds: ['team-3', 'team-4'], value: 2, metric: 'count' },
      { key: 'naughty_list', title: 'Naughty List', teamIds: ['team-1'], value: 3, metric: 'count' },
    ]);
  });

  it('sums only the excess of overbids, shares totals, and counts overbids independently of their size', () => {
    const state = room(4);
    append(state, question('single', 'first', 1000), [1200, 1500, 900, 800]);
    append(state, question('single', 'second', 1000), [1300, null, 900, 800]);
    append(state, question('single', 'third', 1000), [1, null, 900, 800]);
    const { awards } = evaluate(state);
    expect(awards.find(award => award.key === 'biggest_spender')).toMatchObject({ teamIds: ['team-1', 'team-2'], value: 500 });
    expect(awards.find(award => award.key === 'naughty_list')).toMatchObject({ teamIds: ['team-1'], value: 2 });
    expect(awards.find(award => award.key === 'christmas_bargain_hunter')).toMatchObject({ teamIds: ['team-3', 'team-4'], value: 3 });
  });

  it('counts fourth-place qualifying bids and awards Psychic to the most exact bids rather than everyone who was exact', () => {
    const state = room(4);
    append(state, question('single', 'first', 1000), [1000, 1000, 900, 800]);
    append(state, question('single', 'second', 1000), [900, 1000, 800, 700]);
    expect(evaluate(state).awards).toEqual([
      { key: 'christmas_bargain_hunter', title: 'Christmas Bargain Hunter', teamIds: ['team-1', 'team-2', 'team-3', 'team-4'], value: 2, metric: 'count' },
      { key: 'pricing_psychic', title: 'Pricing Psychic', teamIds: ['team-2'], value: 2, metric: 'count' },
    ]);
  });

  it('uses the single smallest relative miss on either side, shares rational ties, and deduplicates psychic winners', () => {
    const state = room();
    append(state, question('single', 'small', 1000), [990, 2000, 2000]);
    append(state, question('cart', 'large', 10000), [null, 10050, 9950]);
    append(state, question('single', 'another', 2000), [null, 2010, 1000]);
    const result = evaluate(state);
    expect(result.awards.find(award => award.key === 'pricing_psychic')).toMatchObject({ teamIds: ['team-2', 'team-3'], value: 0.005, metric: 'relative_error' });
    expect(result.stats.closestBids.map(bid => [bid.teamId, bid.questionId, bid.amountCents])).toEqual([['team-1', 'small', 10], ['team-2', 'another', 10]]);
  });

  it('compares relative errors exactly even when floating division rounds distinct ratios to the same value', () => {
    const state = room(2);
    append(state, question('single', 'large-price', Number.MAX_SAFE_INTEGER), [1, null]);
    append(state, question('single', 'smaller-price', Number.MAX_SAFE_INTEGER - 1), [null, 1]);
    expect(evaluate(state).awards.find(award => award.key === 'pricing_psychic')?.teamIds).toEqual(['team-2']);
  });

  it('omits every zero-valued award and does not invent a psychic winner for missing bids', () => {
    const state = room();
    append(state, question('single', 'missing', 1000), [null, null, null]);
    expect(evaluate(state)).toEqual({ awards: [], stats: { ...emptyStats, questionsPlayed: 1 } });
    append(state, question('single', 'exact', 1000), [1000, null, null]);
    expect(evaluate(state).awards.map(award => [award.key, award.value])).toEqual([['christmas_bargain_hunter', 1], ['pricing_psychic', 1]]);
  });

  it('counts only the final attempt and ignores suggestions, including a second all-over attempt', () => {
    const state = room();
    const first = append(state, question('single', 'rebid', 1000), [900, 1000, null], [100000, 200000, 300000]);
    first.attempts[1]!.suggestions['team-3'] = { 'player-9': { playerId: 'player-9', value: { kind: 'price', amountCents: 1000 }, updatedAt: FIXTURE_NOW } };
    append(state, question('single', 'still-over', 1000), [1100, 1200, null], [50000, 60000, null]);
    const { awards, stats } = evaluate(state);
    expect(awards.map(award => [award.key, award.teamIds, award.value])).toEqual([
      ['biggest_spender', ['team-2'], 200], ['christmas_bargain_hunter', ['team-1', 'team-2'], 1],
      ['pricing_psychic', ['team-2'], 1], ['naughty_list', ['team-1', 'team-2'], 1],
    ]);
    expect(stats).toMatchObject({ questionsPlayed: 2, bidsPlaced: 4, exactBids: 1, overbids: 2 });
    expect(stats.biggestOverbids).toEqual([{ teamId: 'team-2', questionId: 'still-over', productName: 'Product still-over', amountCents: 200 }]);
  });
});

describe('game statistics', () => {
  it('retains all tied highlights, including repeated best bids by a team, in team creation order', () => {
    const state = room();
    append(state, question('single', 'first', 1000), [null, 1000, 1100]);
    append(state, question('cart', 'second', 2000), [2000, 2100, null]);
    append(state, question('showcase', 'third', 4000), [4000, null, 4100]);
    const { stats } = evaluate(state);
    expect(stats).toEqual({
      questionsPlayed: 3, bidsPlaced: 6, exactBids: 3, overbids: 3,
      closestBids: [
        { teamId: 'team-1', questionId: 'second', productName: 'Bundle second', amountCents: 0 },
        { teamId: 'team-1', questionId: 'third', productName: 'Bundle third', amountCents: 0 },
        { teamId: 'team-2', questionId: 'first', productName: 'Product first', amountCents: 0 },
      ],
      biggestOverbids: [
        { teamId: 'team-2', questionId: 'second', productName: 'Bundle second', amountCents: 100 },
        { teamId: 'team-3', questionId: 'first', productName: 'Product first', amountCents: 100 },
        { teamId: 'team-3', questionId: 'third', productName: 'Bundle third', amountCents: 100 },
      ],
      higherLower: emptyStats.higherLower,
    });
  });

  it('includes an overbid in closest highlights and returns no biggest overbid when all bids qualify', () => {
    const state = room();
    append(state, question('single', 'both-sides', 1000), [990, 1010, null]);
    expect(evaluate(state).stats.closestBids.map(bid => bid.teamId)).toEqual(['team-1', 'team-2']);
    const qualifying = room();
    append(qualifying, question('single', 'under', 1000), [900, null, null]);
    expect(evaluate(qualifying).stats.biggestOverbids).toEqual([]);
  });

  it('counts higher/lower eligibility, submissions and correct answers but never treats choices or tiebreaks as price bids', () => {
    const state = room();
    append(state, question('higher_lower', 'higher', 1000, 900), ['higher', 'lower', null]);
    append(state, question('higher_lower', 'lower', 1000, 1100), ['lower', null], undefined, ['team-2', 'team-3']);
    append(state, question('tiebreaker', 'tie-exact', 1000), [1000, 100000000, 1]);
    append(state, question('tiebreaker', 'tie-over', 1000), [100000000, 100000000, 100000000]);
    expect(evaluate(state)).toEqual({ awards: [], stats: {
      ...emptyStats, questionsPlayed: 2, bidsPlaced: 3, higherLower: { correct: 2, submitted: 3, possible: 5, accuracy: 2 / 3 },
    } });
  });

  it('uses null accuracy for no submissions and zero accuracy for submitted wrong answers', () => {
    const state = room();
    append(state, question('higher_lower', 'missing', 1000), [null, null, null]);
    expect(evaluate(state).stats.higherLower).toEqual({ correct: 0, submitted: 0, possible: 3, accuracy: null });
    append(state, question('higher_lower', 'wrong', 1000), ['higher', null, null]);
    expect(evaluate(state).stats.higherLower).toEqual({ correct: 0, submitted: 1, possible: 6, accuracy: 0 });
  });
});

describe('history and standings', () => {
  it('excludes invalidated price/choice questions and their rank snapshots', () => {
    const state = room();
    adjust(state, 'team-2', 100);
    adjust(state, 'team-3', 200);
    const price = append(state, question('single', 'withdrawn', 1000), [100000000, 1000, 1000]);
    const choice = append(state, question('higher_lower', 'withdrawn-choice', 1000), ['lower', 'lower', 'lower']);
    invalidate(state, price);
    invalidate(state, choice);
    adjust(state, 'team-1', 300);
    append(state, question('single', 'valid', 1000), [900, null, null]);
    expect(evaluate(state)).toEqual({ awards: [
      { key: 'christmas_bargain_hunter', title: 'Christmas Bargain Hunter', teamIds: ['team-1'], value: 1, metric: 'count' },
      { key: 'pricing_psychic', title: 'Pricing Psychic', teamIds: ['team-1'], value: 0.1, metric: 'relative_error' },
    ], stats: { ...emptyStats, questionsPlayed: 1, bidsPlaced: 1, closestBids: [{ teamId: 'team-1', questionId: 'valid', productName: 'Product valid', amountCents: 100 }] } });
  });

  it('ignores voided older result sets and adjustments rather than deriving bid counts or current ranks from ledger rows', () => {
    const state = room();
    adjust(state, 'team-2', 10);
    adjust(state, 'team-3', 20);
    const history = append(state, question('single', 'rescored', 1000), [1000, 900, 1100]);
    const baseline = evaluate(state);
    state.scoreLedger.push({ id: 'void-old-score', teamId: 'team-1', points: 1000000, createdAt: FIXTURE_NOW, void: true, voidReason: 'Superseded result', source: { kind: 'question', questionId: history.questionId, attempt: 1, resultSetId: 'old-result' } });
    state.scoreRevision++;
    adjust(state, 'team-1', 1000000, true);
    expect(evaluate(state)).toEqual(baseline);
  });

  it('excludes deleted teams from winners, bid statistics, and eligible higher/lower opportunities', () => {
    const state = room();
    append(state, question('single', 'exact', 1000), [1000, 900, null]);
    append(state, question('single', 'over', 1000), [100000, null, null]);
    append(state, question('higher_lower', 'choice', 1000), ['lower', 'higher', null]);
    const removed = state.teams['team-1']!;
    for (const id of removed.memberIds) { const player = state.players[id]!; player.teamId = null; player.teamJoinedAt = null; player.removedAt = FIXTURE_NOW; }
    removed.deletedAt = FIXTURE_NOW; removed.memberIds = []; removed.captainId = null;
    const { awards, stats } = evaluate(state);
    expect(awards.map(award => [award.key, award.teamIds])).toEqual([['christmas_bargain_hunter', ['team-2']], ['pricing_psychic', ['team-2']]]);
    expect(stats).toEqual({ ...emptyStats, questionsPlayed: 3, bidsPlaced: 2, closestBids: [{ teamId: 'team-2', questionId: 'exact', productName: 'Product exact', amountCents: 100 }], higherLower: { correct: 0, submitted: 1, possible: 2, accuracy: 0 } });
  });

  it('uses the worst recorded rank, including higher/lower, and current ranks after manual adjustments', () => {
    const state = room(4);
    adjust(state, 'team-2', 100);
    append(state, question('single', 'opening', 1000), [null, null, null, null]);
    adjust(state, 'team-3', 200);
    adjust(state, 'team-4', 200);
    append(state, question('higher_lower', 'low-point', 1000), [null, null, null, null]);
    adjust(state, 'team-1', 300);
    adjust(state, 'team-2', 100);
    append(state, question('single', 'recovery', 1000), [null, null, null, null]);
    // A transient adjustment after scoring is not a historical question snapshot.
    adjust(state, 'team-2', -1000);
    adjust(state, 'team-2', 1300);
    const result = evaluate(state);
    expect(result.awards).toEqual([{ key: 'comeback_claus', title: 'The Comeback Claus', teamIds: ['team-1', 'team-2'], value: 2, metric: 'rank_gain' }]);
    expect(result.stats).toEqual({ ...emptyStats, questionsPlayed: 3, higherLower: { correct: 0, submitted: 0, possible: 4, accuracy: null } });
  });

  it('applies chronological tiebreaks within remaining ties when computing final rank, but never samples their snapshots as a worst rank', () => {
    const state = room(4);
    adjust(state, 'team-4', 100);
    append(state, question('single', 'ranked', 1000), [null, null, null, null]);
    adjust(state, 'team-1', 100); adjust(state, 'team-2', 100); adjust(state, 'team-3', 100);
    const first = append(state, question('tiebreaker', 'first-tie', 1000), [900, 900, 1200, null]);
    const second = append(state, question('tiebreaker', 'second-tie', 1000), [800, 900], undefined, ['team-1', 'team-2']);
    state.tiebreakResults = [
      { id: 'first-result', questionId: first.questionId, attempt: 1, scoreRevision: state.scoreRevision, place: 1, teamIds: ['team-1', 'team-2', 'team-3', 'team-4'], completedAt: FIXTURE_NOW,
        entries: [{ teamId: 'team-1', rank: 1, differenceCents: 100 }, { teamId: 'team-2', rank: 1, differenceCents: 100 }, { teamId: 'team-3', rank: 3, differenceCents: 200 }, { teamId: 'team-4', rank: 4, differenceCents: null }] },
      { id: 'second-result', questionId: second.questionId, attempt: 1, scoreRevision: state.scoreRevision, place: 1, teamIds: ['team-1', 'team-2'], completedAt: FIXTURE_NOW + 1,
        entries: [{ teamId: 'team-1', rank: 2, differenceCents: 200 }, { teamId: 'team-2', rank: 1, differenceCents: 100 }] },
    ];
    first.leaderboardAfter.forEach((entry, index) => { entry.rank = [1, 1, 3, 4][index]!; });
    second.leaderboardAfter.forEach((entry, index) => { entry.rank = [2, 1, 3, 4][index]!; });
    state.tiebreakResults.reverse();
    expect(evaluate(state).awards).toEqual([{ key: 'comeback_claus', title: 'The Comeback Claus', teamIds: ['team-2'], value: 1, metric: 'rank_gain' }]);
    // This adjustment clears tiebreaks. Team 4 led every scored snapshot, so its
    // temporary fourth place after the tiebreak must not create a comeback award.
    adjust(state, 'team-4', 100);
    expect(evaluate(state).awards).toEqual([]);
  });
});

describe('fixtures, determinism and purity', () => {
  it.each(Object.entries(ROOM_FIXTURE_FACTORIES))('supports the shipped %s fixture without mutation', (_name, create) => { evaluate(create()); });

  it('returns no awards and zeroed statistics for a new empty lobby or an unscored active question', () => {
    const state = createLobbyFixture(); state.teams = {}; state.players = {};
    expect(evaluate(state)).toEqual({ awards: [], stats: emptyStats });
    for (const create of [ROOM_FIXTURE_FACTORIES.bidding, ROOM_FIXTURE_FACTORIES.allOver, ROOM_FIXTURE_FACTORIES.invalidated]) {
      expect(evaluate(create())).toEqual({ awards: [], stats: emptyStats });
    }
  });

  it('has the expected complete-game totals and comeback from the shipped choice-question snapshots', () => {
    const { awards, stats } = evaluate(createFinishedFixture());
    expect(awards.map(award => [award.key, award.teamIds, award.value])).toEqual([
      ['biggest_spender', ['team-5'], 900], ['christmas_bargain_hunter', ['team-1', 'team-2', 'team-3', 'team-4'], 9],
      ['pricing_psychic', ['team-1'], 9], ['naughty_list', ['team-5'], 9], ['comeback_claus', ['team-2'], 2],
    ]);
    expect(stats).toMatchObject({ questionsPlayed: 15, bidsPlaced: 75, exactBids: 9, overbids: 9, higherLower: { correct: 18, submitted: 30, possible: 36, accuracy: 0.6 } });
    expect(stats.closestBids).toHaveLength(9);
    expect(stats.biggestOverbids).toHaveLength(9);
  });

  it('orders shared results by creation time, preserves insertion order for equal times, and returns detached results', () => {
    const state = room();
    append(state, question('single', 'shared', 1000), [1100, 1100, 1100]);
    state.teams['team-3']!.createdAt = state.teams['team-1']!.createdAt;
    state.teams = Object.fromEntries(Object.entries(state.teams).reverse());
    const result = evaluate(state);
    expect(result.awards.every(award => JSON.stringify(award.teamIds) === JSON.stringify(['team-3', 'team-1', 'team-2']))).toBe(true);
    expect(result.stats.closestBids.map(bid => bid.teamId)).toEqual(['team-3', 'team-1', 'team-2']);
    result.awards[0]!.teamIds.length = 0;
    result.stats.closestBids[0]!.amountCents = -1;
    expect(evaluate(state).stats.closestBids[0]!.amountCents).toBe(100);
    expect(evaluate(state).awards[0]!.teamIds).toEqual(['team-3', 'team-1', 'team-2']);
  });
});
