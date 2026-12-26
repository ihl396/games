import { expect, it } from 'vitest';
import { DEFAULT_TEAM_NAMES, ROUNDS } from '../../../shared/src/index';
import { advanceToBidding, harness, revealAndScore, success } from './test-support';

it('plays the deterministic 22-player, six-team party through four rounds, recovery, prize tiebreaks and the complete final', () => {
  const h = harness();
  const teams: string[] = [];
  const captains: string[] = [];
  let guest = 0;
  for (const [index, size] of [4, 4, 4, 4, 3, 3].entries()) {
    for (let member = 0; member < size; member++) {
      const playerId = success(h.register(++guest)).data!.playerId;
      if (member === 0) {
        success(h.player(playerId, { type: 'team.create', name: DEFAULT_TEAM_NAMES[index]! }));
        teams.push(h.state.players[playerId]!.teamId!); captains.push(playerId);
      } else success(h.player(playerId, { type: 'team.join', teamId: teams[index]! }));
    }
  }
  expect(Object.keys(h.state.players)).toHaveLength(22);
  expect(Object.values(h.state.teams).map(team => team.memberIds.length)).toEqual([4, 4, 4, 4, 3, 3]);
  const expected = [0, 0, 0, 0, 0, 0];
  let scored = 0;
  success(h.host({ type: 'game.start' }));
  for (let roundIndex = 0; roundIndex < 4; roundIndex++) {
    expect(h.state.phase).toBe('round_intro');
    expect(h.state.cursor).toEqual({ roundIndex, questionIndex: 0 });
    success(h.host({ type: 'round.begin' }));
    for (let index = 0; index < ROUNDS[roundIndex]!.count; index++) {
      if (roundIndex === 0 && index === 2) {
        const replaced = h.state.activeQuestion!.questionId;
        success(h.host({ type: 'question.invalidate', replaceWithBackup: true }));
        expect(h.state.history.at(-1)).toMatchObject({ questionId: replaced, invalidated: true, results: [] });
        expect(teams.map(id => h.state.teams[id]!.totalPoints)).toEqual(expected);
        success(h.host({ type: 'game.next' }));
        expect(h.state.activeQuestion!.questionId).toBe('test-question-backup-single');
      }
      advanceToBidding(h);
      const question = h.state.lineup.rounds[roundIndex]!.questions[index]!;
      const actual = 'items' in question ? question.items.reduce((total, item) => total + item.quantity * item.product.priceCents, 0) : question.product.priceCents;
      if (roundIndex === 0 && index === 1) {
        for (const captain of captains) success(h.player(captain, { type: 'bid.submit', value: { kind: 'price', amountCents: actual + 1000 } }));
        success(h.host({ type: 'bidding.close' }));
        expect(h.state.activeQuestion!.currentAttempt.allOver).toBe(true);
        success(h.host({ type: 'rebid.start' }));
        expect(h.state.activeQuestion!.attempt).toBe(2);
      }
      for (let team = 0; team < 5; team++) {
        const value = question.type === 'higher_lower'
          ? { kind: 'choice' as const, choice: ([0, 2, 3].includes(team) ? 'lower' : 'higher') as 'lower' | 'higher' }
          : { kind: 'price' as const, amountCents: [actual, actual - 100, actual - 200, actual - 200, actual + 100][team]! };
        success(h.player(captains[team]!, { type: 'bid.submit', value, commandId: `bid-${question.id}-${team}` }));
        expect(success(h.player(captains[team]!, { type: 'bid.submit', value, commandId: `bid-${question.id}-${team}` })).changed).toBe(false);
      }
      revealAndScore(h);
      scored++;
      const earned = question.type === 'higher_lower' ? [50, 0, 50, 50, 0, 0] : question.type === 'showcase' ? [600, 180, 90, 90, 0, 0] : [200, 60, 30, 30, 0, 0];
      for (let team = 0; team < 6; team++) expected[team]! += earned[team]!;
      const ranks = expected.map(points => 1 + expected.filter(other => other > points).length);
      expect(teams.map(id => h.state.teams[id]!.totalPoints)).toEqual(expected);
      const history = h.state.history.at(-1)!;
      expect(history.results.map(result => result.points)).toEqual(earned);
      expect(teams.map(id => history.leaderboardAfter.find(entry => entry.teamId === id)!.rank)).toEqual(ranks);
      expect(h.state.scoreRevision).toBe(scored + Number(scored >= 3));
      success(h.host({ type: 'leaderboard.show' }));
      if (roundIndex < 3 || index < ROUNDS[roundIndex]!.count - 1) success(h.host({ type: 'game.next' }));
    }
  }
  expect(expected).toEqual([2900, 780, 690, 690, 0, 0]);
  expect(h.state.scoreLedger).toHaveLength(scored * teams.length);
  expect(h.state.history).toHaveLength(scored + 1); // Includes the invalidated question.
  expect(h.host({ type: 'game.next' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
  success(h.host({ type: 'score.adjust', teamId: teams[1]!, deltaPoints: 10, reason: 'Host correction for the party' }));
  expected[1]! += 10;
  expect(teams.map(id => h.state.teams[id]!.totalPoints)).toEqual(expected);
  expect(h.host({ type: 'tiebreaker.start', place: 1 })).toMatchObject({ ok: false, error: { code: 'NOT_ELIGIBLE' } });
  const revision = h.state.scoreRevision;
  for (const tieIndex of [0, 1]) {
    success(h.host({ type: 'tiebreaker.start', place: 3 }));
    expect(h.state.activeQuestion!.eligibleTeamIds).toEqual([teams[2], teams[3]]);
    advanceToBidding(h);
    const question = h.state.lineup.tiebreakers[tieIndex]!;
    success(h.player(captains[2]!, { type: 'bid.submit', value: { kind: 'price', amountCents: question.product.priceCents + (tieIndex === 0 ? 100 : 50) } }));
    success(h.player(captains[3]!, { type: 'bid.submit', value: { kind: 'price', amountCents: question.product.priceCents - 100 } }));
    revealAndScore(h);
    expect(h.state.tiebreakResults[tieIndex]!.entries.map(entry => entry.rank)).toEqual(tieIndex === 0 ? [1, 1] : [1, 2]);
    expect(h.state.scoreRevision).toBe(revision);
    expect(teams.map(id => h.state.teams[id]!.totalPoints)).toEqual(expected);
  }
  expect(teams.map(id => h.state.history.at(-1)!.leaderboardAfter.find(entry => entry.teamId === id)!.rank)).toEqual([1, 2, 3, 4, 5, 5]);
  success(h.host({ type: 'final.start' }));
  expect(h.state.finalStep).toBe('intro');
  for (const step of ['third', 'second', 'first', 'awards', 'standings']) { success(h.host({ type: 'final.next' })); expect(h.state.finalStep).toBe(step); }
  expect(h.host({ type: 'final.next' })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
  const ended = success(h.host({ type: 'game.end' }));
  expect(ended.notices.map(notice => notice.event.type)).toContain('game.completed');
  expect(h.state.phase).toBe('ended');
  expect(teams.map(id => h.state.teams[id]!.totalPoints)).toEqual([2900, 790, 690, 690, 0, 0]);
}, 120000);
