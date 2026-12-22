import type { Awards } from '../contracts/awards';
import type { QuestionHistory, RoomState, TeamState } from '../domain/room-state';
import type { Award, BidHighlight, GameStats } from '../../../shared/src/index';

function liveTeams(state: Readonly<RoomState>): TeamState[] {
  return Object.values(state.teams).filter(team => team.deletedAt === null).sort((a, b) => a.createdAt - b.createdAt);
}

function scoredQuestions(state: Readonly<RoomState>): QuestionHistory[] {
  // Valid RoomState histories have exactly one live result set for each such question.
  // Reading history once also avoids counting void ledger entries or manual adjustments.
  return state.history.filter(history => !history.invalidated && history.resultSetId !== null && history.question.type !== 'tiebreaker');
}

interface PriceSubmission {
  teamId: string; questionId: string; productName: string;
  bidCents: number; actualCents: number; missCents: number;
}

interface TeamMetrics { spending: number; qualifying: number; exact: number; over: number; gain: number }

function priceSubmissions(teams: readonly TeamState[], histories: readonly QuestionHistory[]): PriceSubmission[] {
  const submissions: PriceSubmission[] = [];
  // Team order first, then history order, retains all tied highlights deterministically.
  for (const team of teams) {
    for (const history of histories) {
      const question = history.question;
      if (question.type === 'higher_lower' || question.type === 'tiebreaker') continue;
      const bid = history.attempts.find(attempt => attempt.number === history.finalAttempt)?.lockedBids[team.id];
      if (bid?.value.kind !== 'price') continue;
      const actualCents = 'items' in question
        ? question.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0)
        : question.product.priceCents;
      submissions.push({
        teamId: team.id, questionId: history.questionId,
        productName: 'items' in question ? question.title : question.product.name,
        bidCents: bid.value.amountCents, actualCents, missCents: Math.abs(bid.value.amountCents - actualCents),
      });
    }
  }
  return submissions;
}

/** Current ranks include adjustments and chronological tiebreaks; historical ranks stay as recorded. */
function finalRanks(state: Readonly<RoomState>, teams: readonly TeamState[]): Map<string, number> {
  let groups: TeamState[][] = [];
  for (const team of [...teams].sort((a, b) => b.totalPoints - a.totalPoints)) {
    const last = groups.at(-1);
    if (last?.[0]?.totalPoints === team.totalPoints) last.push(team);
    else groups.push([team]);
  }
  for (const result of [...state.tiebreakResults].sort((a, b) => a.completedAt - b.completedAt)) {
    const ranks = new Map(result.entries.map(entry => [entry.teamId, entry.rank]));
    groups = groups.flatMap(group => {
      if (group.length < 2 || !group.every(team => ranks.has(team.id))) return [group];
      const split = new Map<number, TeamState[]>();
      for (const team of group) {
        const rank = ranks.get(team.id)!;
        const tied = split.get(rank) ?? [];
        tied.push(team);
        split.set(rank, tied);
      }
      return [...split.entries()].sort(([a], [b]) => a - b).map(([, tied]) => tied);
    });
  }
  const ranks = new Map<string, number>();
  let rank = 1;
  for (const group of groups) {
    for (const team of group) ranks.set(team.id, rank);
    rank += group.length;
  }
  return ranks;
}

function compareRelativeError(a: PriceSubmission, b: PriceSubmission): bigint {
  // Cross-products can exceed safe integer cents even though each price is safe.
  return BigInt(a.missCents) * BigInt(b.actualCents) - BigInt(b.missCents) * BigInt(a.actualCents);
}

export function computeAwards(state: Readonly<RoomState>): Award[] {
  const teams = liveTeams(state);
  const histories = scoredQuestions(state);
  const bids = priceSubmissions(teams, histories);
  const counts = new Map<string, TeamMetrics>(teams.map(team => [team.id, { spending: 0, qualifying: 0, exact: 0, over: 0, gain: 0 }]));
  for (const bid of bids) {
    const team = counts.get(bid.teamId)!;
    if (bid.bidCents > bid.actualCents) { team.spending += bid.missCents; team.over++; }
    else { team.qualifying++; if (bid.missCents === 0) team.exact++; }
  }
  const ranks = finalRanks(state, teams);
  for (const history of histories) {
    for (const entry of history.leaderboardAfter) {
      const team = counts.get(entry.teamId);
      if (team) team.gain = Math.max(team.gain, entry.rank - ranks.get(entry.teamId)!);
    }
  }

  const awards: Award[] = [];
  function addMaximum(key: Award['key'], title: string, metric: Award['metric'], field: keyof TeamMetrics): void {
    const value = Math.max(0, ...teams.map(team => counts.get(team.id)![field]));
    if (value > 0) awards.push({ key, title, metric, value, teamIds: teams.filter(team => counts.get(team.id)![field] === value).map(team => team.id) });
  }
  addMaximum('biggest_spender', 'Biggest Spender', 'cents', 'spending');
  addMaximum('christmas_bargain_hunter', 'Christmas Bargain Hunter', 'count', 'qualifying');
  if (bids.some(bid => bid.missCents === 0)) {
    addMaximum('pricing_psychic', 'Pricing Psychic', 'count', 'exact');
  } else if (bids.length > 0) {
    const best = bids.reduce((closest, bid) => compareRelativeError(bid, closest) < 0n ? bid : closest);
    const winners = new Set(bids.filter(bid => compareRelativeError(bid, best) === 0n).map(bid => bid.teamId));
    awards.push({ key: 'pricing_psychic', title: 'Pricing Psychic', metric: 'relative_error', value: best.missCents / best.actualCents, teamIds: teams.filter(team => winners.has(team.id)).map(team => team.id) });
  }
  addMaximum('naughty_list', 'Naughty List', 'count', 'over');
  addMaximum('comeback_claus', 'The Comeback Claus', 'rank_gain', 'gain');
  return awards;
}

function highlights(bids: readonly PriceSubmission[], miss: number): BidHighlight[] {
  return bids.filter(bid => bid.missCents === miss).map(bid => ({ teamId: bid.teamId, questionId: bid.questionId, productName: bid.productName, amountCents: bid.missCents }));
}

export function computeGameStats(state: Readonly<RoomState>): GameStats {
  const teams = liveTeams(state);
  const histories = scoredQuestions(state);
  const bids = priceSubmissions(teams, histories);
  const overbids = bids.filter(bid => bid.bidCents > bid.actualCents);
  const higherLower: GameStats['higherLower'] = { correct: 0, submitted: 0, possible: 0, accuracy: null };
  for (const history of histories) {
    const question = history.question;
    if (question.type !== 'higher_lower') continue;
    const correct = question.product.priceCents > question.proposedPriceCents ? 'higher' : 'lower';
    const attempt = history.attempts.find(candidate => candidate.number === history.finalAttempt);
    for (const team of teams) {
      if (!history.eligibleTeamIds.includes(team.id)) continue;
      higherLower.possible++;
      const bid = attempt?.lockedBids[team.id];
      if (bid?.value.kind === 'choice') {
        higherLower.submitted++;
        if (bid.value.choice === correct) higherLower.correct++;
      }
    }
  }
  if (higherLower.submitted > 0) higherLower.accuracy = higherLower.correct / higherLower.submitted;
  return {
    questionsPlayed: histories.length, bidsPlaced: bids.length + higherLower.submitted,
    exactBids: bids.filter(bid => bid.missCents === 0).length, overbids: overbids.length,
    closestBids: highlights(bids, bids.reduce((best, bid) => Math.min(best, bid.missCents), Infinity)),
    biggestOverbids: highlights(overbids, overbids.reduce((best, bid) => Math.max(best, bid.missCents), 0)),
    higherLower,
  };
}
export function createAwards(): Awards { return { computeAwards, computeGameStats }; }
