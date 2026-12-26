import { describe, expect, it } from 'vitest';
import { hostCommandSchema } from '../../../shared/src';
import { editedLineupFixture, hostFixture } from './catalogue';
import { dealOrder, lineupOrder, shuffleOrder } from './shuffle';

// This draw leaves every Fisher–Yates swap in place. A click should still give a new order.
const identity = () => .99999;

describe('room order commands', () => {
  it('shuffles only the requested group, leaving the original intact for undo', () => {
    const { lineup } = editedLineupFixture();
    const original = structuredClone(lineup);
    const before = lineupOrder(lineup);
    const { questionIds: ids } = before;
    const groups = [
      ...lineup.rounds.map(round => ({ id: round.id, count: round.questions.length })),
      { id: 'backups' as const, count: lineup.backups.length },
      { id: 'tiebreakers' as const, count: lineup.tiebreakers.length },
    ];
    const all = shuffleOrder(lineup, 'all', identity).questionIds;
    let offset = 0;
    for (const group of groups) {
      const next = offset + group.count;
      const result = shuffleOrder(lineup, group.id, identity).questionIds;
      const changed = result.slice(offset, next);
      expect(result.slice(0, offset)).toEqual(ids.slice(0, offset));
      expect(result.slice(next)).toEqual(ids.slice(next));
      if (group.count > 1) expect(changed).not.toEqual(ids.slice(offset, next));
      expect([...changed].sort()).toEqual(ids.slice(offset, next).sort());
      expect(all.slice(offset, next)).toEqual(group.id === 'backups' ? ids.slice(offset, next) : changed);
      offset = next;
    }
    expect(lineup).toEqual(original);
    expect(lineupOrder(original)).toEqual(before);
  });

  it.each([0, .3, .7, .99999])('draws in every round with a backup, preserving the 3/3 split and entire pool (%s)', value => {
    const { lineup } = hostFixture();
    const choices = lineup.rounds[2].questions;
    const added = lineup.backups.find(q => q.type === 'higher_lower')!;
    for (const q of choices.slice(0, 3)) q.proposedPriceCents = q.product.priceCents + 1;
    const old = structuredClone(lineup);
    const command = dealOrder(lineup, 'all', () => value);
    const drawn = command.questionIds;
    expect(hostCommandSchema.safeParse({ ...command, commandId: 'draw' }).success).toBe(true);
    expect([...drawn].sort()).toEqual(lineupOrder(old).questionIds.sort());
    let offset = 0;
    for (const round of lineup.rounds) {
      const ids = drawn.slice(offset, offset + round.questions.length);
      const spare = lineup.backups.find(q => q.type === round.type)!;
      expect(ids).toContain(spare.id);
      const valid = [spare.id, ...round.questions.map(q => q.id)];
      expect(ids.every(id => valid.includes(id))).toBe(true);
      if (round.type === 'higher_lower') {
        const high = [...choices, added].filter(q => q.product.priceCents > q.proposedPriceCents);
        expect(high.filter(q => ids.includes(q.id))).toHaveLength(3);
      }
      offset += ids.length;
    }
    expect(drawn.slice(-lineup.tiebreakers.length)).not.toEqual(lineup.tiebreakers.map(q => q.id));
    expect(lineup).toEqual(old);
  });

  it('deals just the showcase and returns its original question to the same backup slot', () => {
    const { lineup } = hostFixture();
    const expected = lineupOrder(lineup);
    const old = expected.questionIds.indexOf(lineup.rounds[3].questions[0]!.id);
    const spare = expected.questionIds.indexOf(lineup.backups.find(q => q.type === 'showcase')!.id);
    const ids = expected.questionIds;
    [ids[spare], ids[old]] = [ids[old]!, ids[spare]!];
    expect(dealOrder(lineup, 'round4')).toEqual(expected);
  });

  it('uses scarce answers in an unbalanced import and falls back to shuffling when there are no backups', () => {
    const { lineup } = hostFixture();
    const onlyLower = lineup.backups.find(q => q.type === 'higher_lower')!;
    onlyLower.proposedPriceCents = onlyLower.product.priceCents + 1;
    const { questionIds } = dealOrder(lineup, 'round3', identity);
    const [singles, carts, choices] = lineup.rounds;
    const start = singles.questions.length + carts.questions.length;
    expect(questionIds.slice(start, start + choices.questions.length)).toContain(onlyLower.id);
    lineup.backups = [];
    expect(dealOrder(lineup, 'all', identity)).toEqual(shuffleOrder(lineup, 'all', identity));
  });
});
