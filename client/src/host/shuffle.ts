import type { ResolvedLineup, ResolvedQuestion, RoundId } from '../../../shared/src';
import type { HostCommandInput } from '../core';

type Reorder = Extract<HostCommandInput, { type: 'lineup.reorder' }>;
type Scope = RoundId | 'backups' | 'tiebreakers';
type Random = () => number;
const id = (question: ResolvedQuestion) => question.id;

function groups(lineup: ResolvedLineup) {
  return [
    ...lineup.rounds,
    { id: 'backups', questions: lineup.backups },
    { id: 'tiebreakers', questions: lineup.tiebreakers },
  ];
}

/** Capture only IDs for undo, so subsequent product or price edits survive. */
export function lineupOrder(lineup: ResolvedLineup): Reorder {
  return { type: 'lineup.reorder', questionIds: groups(lineup).flatMap(group => group.questions.map(id)) };
}

function shuffled<T>(items: readonly T[], random: Random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

function newOrder(questions: ResolvedQuestion[], random: Random) {
  const ids = shuffled(questions, random).map(id);
  // Even a shuffle that draws the identity should visibly change the order.
  if (ids.length > 1 && ids.every((value, i) => value === questions[i]!.id)) ids.push(ids.shift()!);
  return ids;
}

export function shuffleOrder(lineup: ResolvedLineup, scope: Scope | 'all' = 'all', random: Random = Math.random): Reorder {
  const questionIds = groups(lineup).flatMap(group =>
    (scope === 'all' ? group.id !== 'backups' : group.id === scope)
      ? newOrder(group.questions, random) : group.questions.map(id));
  return { type: 'lineup.reorder', questionIds };
}

const higher = (q: ResolvedQuestion) => q.type === 'higher_lower' && q.product.priceCents > q.proposedPriceCents;

/** Draw from current questions and matching backups, keeping the original slot counts. */
export function dealOrder(lineup: ResolvedLineup, scope: RoundId | 'all' = 'all', random: Random = Math.random): Reorder {
  const backups = lineup.backups.map(id);
  const official = lineup.rounds.flatMap(round => {
    if (scope !== 'all' && scope !== round.id) return round.questions.map(id);
    const spares = lineup.backups.filter(q => q.type === round.type);
    if (!spares.length) return newOrder(round.questions, random);

    const current: Exclude<ResolvedQuestion, { type: 'tiebreaker' }>[] = round.questions;
    const count = current.length;
    const pool = shuffled([...current, ...spares], random);
    let drawn = pool.slice(0, count);
    if (round.type === 'higher_lower') {
      // After edits or an import one side may be short. Get as close to 3/3 as possible.
      const high = pool.filter(higher);
      const low = pool.filter(q => !higher(q));
      const n = Math.min(high.length, Math.max(count / 2, count - low.length));
      drawn = shuffled([...high.slice(0, n), ...low.slice(0, count - n)], random);
    }
    // If the same set came up, promote a backup without changing the answer split.
    if (drawn.every(q => current.includes(q))) {
      const spare = spares[Math.floor(random() * spares.length)]!;
      drawn[drawn.findIndex(q => higher(q) === higher(spare))] = spare;
    }
    // Put displaced questions into the vacated slots. Other backup priorities stay intact.
    const displaced = current.filter(q => !drawn.includes(q));
    for (const q of drawn) {
      const slot = lineup.backups.indexOf(q);
      if (slot >= 0) backups[slot] = displaced.shift()!.id;
    }
    return drawn.map(id);
  });
  const ties = scope === 'all' ? newOrder(lineup.tiebreakers, random) : lineup.tiebreakers.map(id);
  return { type: 'lineup.reorder', questionIds: [...official, ...backups, ...ties] };
}
