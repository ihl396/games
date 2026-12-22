import type { Scoring } from '../contracts/scoring';

/** Small offline test double. Production uses only the injected Scoring interface. */
export function referenceScoring(): Scoring {
  return {
    totalPrice(items) {
      const total = items.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
      if (!Number.isSafeInteger(total)) throw new RangeError('Unsafe total');
      return total;
    },
    isAllOver: (bids, actual) => bids.length > 0 && bids.every(bid => bid.amountCents > actual),
    scoreClosest({ teamIds, bids, actualCents, rules }) {
      return teamIds.map(teamId => {
        const bid = bids.find(bid => bid.teamId === teamId);
        if (!bid) return { teamId, points: 0, rank: null, outcome: 'missing', differenceCents: null };
        const differenceCents = Math.abs(bid.amountCents - actualCents);
        if (bid.amountCents > actualCents) return { teamId, points: 0, rank: null, outcome: 'over', differenceCents };
        const rank = 1 + bids.filter(other => other.amountCents <= actualCents && other.amountCents > bid.amountCents).length;
        const exact = bid.amountCents === actualCents;
        return { teamId, points: exact ? rules.exact : rules.places[rank - 1] ?? 0, rank, outcome: exact ? 'exact' : 'qualifying', differenceCents };
      });
    },
    scoreHigherLower({ teamIds, bids, actualCents, proposedPriceCents, correctPoints }) {
      return teamIds.map(teamId => {
        const bid = bids.find(bid => bid.teamId === teamId);
        const correct = bid?.choice === (actualCents > proposedPriceCents ? 'higher' : 'lower');
        return { teamId, points: correct ? correctPoints : 0, rank: null, outcome: !bid ? 'missing' : correct ? 'correct' : 'incorrect', differenceCents: null };
      });
    },
    rankTiebreak({ teamIds, bids, actualCents }) {
      const entries = teamIds.map(teamId => {
        const bid = bids.find(bid => bid.teamId === teamId);
        return { teamId, differenceCents: bid ? Math.abs(bid.amountCents - actualCents) : null };
      });
      return entries.map(entry => ({ ...entry, rank: 1 + entries.filter(other => (other.differenceCents ?? Infinity) < (entry.differenceCents ?? Infinity)).length })).sort((a, b) => a.rank - b.rank);
    },
    rankLeaderboard({ teams, tiebreakResults }) {
      let groups: typeof teams[number][][] = [];
      for (const team of [...teams].sort((a, b) => b.totalPoints - a.totalPoints)) {
        const last = groups.at(-1);
        if (last?.[0]?.totalPoints === team.totalPoints) last.push(team);
        else groups.push([team]);
      }
      for (const result of tiebreakResults) groups = groups.flatMap(group => {
        if (group.length < 2 || !group.every(team => result.teamIds.includes(team.teamId))) return [group];
        const rank = (id: string) => result.entries.find(entry => entry.teamId === id)?.rank ?? Infinity;
        const split: typeof groups = [];
        for (const team of [...group].sort((a, b) => rank(a.teamId) - rank(b.teamId))) {
          const last = split.at(-1);
          if (last?.[0] && rank(last[0].teamId) === rank(team.teamId)) last.push(team);
          else split.push([team]);
        }
        return split;
      });
      let preceding = 0;
      return groups.flatMap(group => { const rank = preceding + 1; preceding += group.length; return group.map(team => ({ ...team, rank })); });
    },
  };
}
