import type { Scoring } from '../contracts/scoring';

/** Partition an already ordered array without changing its elements or their order. */
function tiedGroups<T>(ordered: readonly T[], value: (entry: T) => number): T[][] {
  const groups: T[][] = [];
  for (const entry of ordered) {
    const last = groups[groups.length - 1];
    if (last && value(last[0]!) === value(entry)) last.push(entry);
    else groups.push([entry]);
  }
  return groups;
}

export function createScoring(): Scoring {
  return {
    scoreClosest({ teamIds, bids, actualCents, rules }) {
      const amounts = new Map(bids.map(bid => [bid.teamId, bid.amountCents]));
      const qualifying = bids.filter(bid => bid.amountCents <= actualCents);
      return teamIds.map(teamId => {
        const amount = amounts.get(teamId);
        if (amount === undefined) return { teamId, points: 0, rank: null, outcome: 'missing', differenceCents: null };
        const differenceCents = Math.abs(actualCents - amount);
        if (amount > actualCents) return { teamId, points: 0, rank: null, outcome: 'over', differenceCents };
        const rank = 1 + qualifying.filter(bid => bid.amountCents > amount).length;
        const exact = amount === actualCents;
        return { teamId, points: exact ? rules.exact : rules.places[rank - 1] ?? 0, rank, outcome: exact ? 'exact' : 'qualifying', differenceCents };
      });
    },
    scoreHigherLower({ teamIds, bids, actualCents, proposedPriceCents, correctPoints }) {
      if (actualCents === proposedPriceCents) throw new RangeError('Actual price must differ from proposed price');
      const answer = actualCents > proposedPriceCents ? 'higher' : 'lower';
      const choices = new Map(bids.map(bid => [bid.teamId, bid.choice]));
      return teamIds.map(teamId => {
        const choice = choices.get(teamId);
        return {
          teamId, points: choice === answer ? correctPoints : 0, rank: null, differenceCents: null,
          outcome: choice === undefined ? 'missing' : choice === answer ? 'correct' : 'incorrect',
        };
      });
    },
    rankTiebreak({ teamIds, bids, actualCents }) {
      const amounts = new Map(bids.map(bid => [bid.teamId, bid.amountCents]));
      const entries = teamIds.map(teamId => {
        const amount = amounts.get(teamId);
        return { teamId, differenceCents: amount === undefined ? null : Math.abs(actualCents - amount) };
      });
      // Stable sort preserves teamIds order for equal misses, including missing bids.
      entries.sort((a, b) => {
        if (a.differenceCents === b.differenceCents) return 0;
        if (a.differenceCents === null) return 1;
        if (b.differenceCents === null) return -1;
        return a.differenceCents - b.differenceCents;
      });
      let rank = 1;
      return entries.map((entry, index) => {
        if (index > 0 && entry.differenceCents !== entries[index - 1]!.differenceCents) rank = index + 1;
        return { ...entry, rank };
      });
    },
    isAllOver(bids, actualCents) {
      return bids.length > 0 && bids.every(bid => bid.amountCents > actualCents);
    },
    totalPrice(items) {
      let total = 0;
      for (const { priceCents, quantity } of items) {
        if (!Number.isSafeInteger(priceCents) || priceCents <= 0 || !Number.isSafeInteger(quantity) || quantity <= 0) {
          throw new RangeError('Prices and quantities must be positive safe integers');
        }
        total += priceCents * quantity;
        if (!Number.isSafeInteger(total)) throw new RangeError('Total price must be safe integer cents');
      }
      return total;
    },
    rankLeaderboard({ teams, tiebreakResults }) {
      let groups = tiedGroups([...teams].sort((a, b) => b.totalPoints - a.totalPoints), team => team.totalPoints);
      // Equal timestamps retain caller order; later results may only refine existing ties.
      const chronological = [...tiebreakResults].sort((a, b) => a.completedAt - b.completedAt);
      for (const result of chronological) {
        const eligible = new Set(result.teamIds);
        const ranks = new Map(result.entries.filter(entry => eligible.has(entry.teamId)).map(entry => [entry.teamId, entry.rank]));
        groups = groups.flatMap(group => {
          // A partial result cannot establish where an unrepresented team belongs.
          if (group.length < 2 || !group.every(team => ranks.has(team.teamId))) return [group];
          return tiedGroups([...group].sort((a, b) => ranks.get(a.teamId)! - ranks.get(b.teamId)!), team => ranks.get(team.teamId)!);
        });
      }
      let rank = 1;
      return groups.flatMap(group => {
        const entries = group.map(team => ({ ...team, rank }));
        rank += group.length;
        return entries;
      });
    },
  };
}
