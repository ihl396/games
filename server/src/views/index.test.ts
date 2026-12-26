import { describe, expect, it } from 'vitest';
import { FINAL_STEPS, QUESTION_STAGES, ROUNDS } from '../../../shared/src/index';
import type { ResolvedQuestion, TimerState } from '../../../shared/src/index';
import {
  createAllOverFixture, createBiddingFixture, createCartRevealFixture, createFinishedFixture,
  createInvalidatedFixture, createLobbyFixture, createResultsFixture, createTiebreakFixture, ROOM_FIXTURE_FACTORIES,
} from '../testing/fixtures';
import { createViews } from './index';
import { allQuestions, deepFreeze, dependencies, extras, poisonObjects, questionItems, trackedDependencies } from './test-support';

describe('host console', () => {
  it('copies the entire frozen lineup, history and audit without suggestions or credentials', () => {
    const state = createFinishedFixture();
    state.auditLog = createInvalidatedFixture().auditLog;
    state.auditLog.push({ id: 'player-audit', at: 123, actor: { role: 'player', playerId: 'player-1' }, action: 'team.join', detail: 'Joined a team', commandId: 'command-secret', target: { kind: 'room' } });
    state.auditLog.push({ id: 'system-audit', at: 124, actor: { role: 'system' }, action: 'room.restored', detail: 'Restored', commandId: null, target: { kind: 'room' } });
    state.players['player-2']!.rejoin = { tokenHash: 'b'.repeat(64), expiresAt: extras.serverNow + 1000 };
    poisonObjects(state);
    const view = createViews(dependencies()).projectHost(state, extras);
    expect(view.lineup.rounds.map(round => round.questions.length)).toEqual(ROUNDS.map(round => round.count));
    expect(view.lineup.backups).toHaveLength(4);
    expect(view.lineup.tiebreakers).toHaveLength(5);
    for (const question of allQuestions(state)) {
      const projected = [...view.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions), ...view.lineup.backups, ...view.lineup.tiebreakers].find(q => q.id === question.id)!;
      expect(questionItems(projected).map(item => item.product.priceCents)).toEqual(questionItems(question).map(item => item.product.priceCents));
      expect(questionItems(projected)[0]!.product.model).toBe(questionItems(question)[0]!.product.model);
      expect(questionItems(projected)[0]!.product.sourceUrl).toBe(questionItems(question)[0]!.product.sourceUrl);
    }
    expect(view.history).toHaveLength(18); // 17 official questions and one tiebreak.
    expect(view.history[1]!.attempts.map(attempt => attempt.attempt)).toEqual([1, 2]);
    expect(view.auditLog.map(entry => entry.actor)).toEqual(['host', 'player:player-1', 'system']);
    expect(view.players.find(player => player.id === 'player-1')).toMatchObject({ connected: true, hasSession: true });
    expect(view.players.find(player => player.id === 'player-5')?.connected).toBe(false);
    expect(view.players.find(player => player.id === 'player-2')).toMatchObject({ connected: false, rejoinExpiresAt: extras.serverNow + 1000 });
    const json = JSON.stringify(view);
    for (const key of ['suggestions', 'tokenHash', 'deviceId', 'commandReceipts', 'fingerprint', 'leakProbe', 'sessionId', 'commandId']) expect(json).not.toContain(`"${key}"`);
  });

  it.each(QUESTION_STAGES)('forwards legality exactly and gates allOver/results at %s', stage => {
    const state = createResultsFixture();
    state.activeQuestion!.stage = stage;
    state.activeQuestion!.currentAttempt.allOver = true;
    const deps = trackedDependencies();
    const commands = ['game.reset', 'bidding.reopen', 'lineup.reload'] as const;
    deps.getLegalHostCommandTypes.mockReturnValue([...commands]);
    const view = createViews(deps).projectHost(state, extras);
    expect(view.legalCommands).toEqual(commands);
    expect(deps.getLegalHostCommandTypes).toHaveBeenCalledExactlyOnceWith(state);
    expect(view.activeQuestion?.lockedBids).toHaveLength(5);
    expect(view.activeQuestion?.actualTotalCents).toBe(1000);
    expect(view.activeQuestion?.allOver).toBe(['preview', 'presenting', 'bidding'].includes(stage) ? null : true);
    expect(view.activeQuestion?.results).toEqual(stage === 'results' ? state.history[0]!.results : null);
    expect(deps.scoring.scoreClosest).not.toHaveBeenCalled();
  });

  it('retains invalidated questions and their voided results for host history', () => {
    const state = createInvalidatedFixture();
    const host = createViews(dependencies()).projectHost(state, extras);
    expect(host.activeQuestion).toBeNull();
    expect(host.history[0]).toMatchObject({ invalidated: true, results: state.history[0]!.results, question: state.history[0]!.question });
    state.history[0]!.resultSetId = null;
    state.history[0]!.results = [];
    expect(createViews(dependencies()).projectHost(state, extras).history[0]?.results).toBeNull();
  });
});

describe('player identity and team privacy', () => {
  it('projects each of the 22 players, their own bid/suggestions and their captain', () => {
    const state = createBiddingFixture();
    const views = createViews(dependencies());
    for (const player of Object.values(state.players)) {
      const view = views.projectPlayer(state, player.id, extras);
      const team = state.teams[player.teamId!]!;
      expect(view.playerId).toBe(player.id);
      expect(view.ownTeam?.teamId).toBe(team.id);
      expect(view.teams.find(candidate => candidate.id === team.id)?.captainId).toBe(team.captainId);
      expect(view.ownTeam?.lockedBid).toEqual(state.activeQuestion!.currentAttempt.lockedBids[team.id]?.value ?? null);
      expect(view.ownTeam?.suggestions).toEqual(Object.values(state.activeQuestion!.currentAttempt.suggestions[team.id] ?? {}));
      expect(view.ownTeam?.canClaimCaptain).toBe(team.captainId !== player.id && extras.presence[team.captainId!] !== true);
    }
    expect(views.projectDisplay(state, extras).activeQuestion).not.toHaveProperty('answers');
    expect(views.projectPlayer(state, 'player-1', extras).activeQuestion).not.toHaveProperty('answers');
    expect(views.projectHost(state, extras).activeQuestion).not.toHaveProperty('suggestions');
  });

  it('updates captain claims from presence alone, including an absent presence entry', () => {
    const views = createViews(dependencies());
    const state = createBiddingFixture();
    expect(views.projectPlayer(state, 'player-2', extras).ownTeam?.canClaimCaptain).toBe(false);
    expect(views.projectPlayer(state, 'player-2', { ...extras, presence: {} }).ownTeam?.canClaimCaptain).toBe(true);
    expect(views.projectPlayer(state, 'player-1', { ...extras, presence: {} }).ownTeam?.canClaimCaptain).toBe(false);
    state.teams['team-1']!.captainId = 'player-2';
    expect(views.projectPlayer(state, 'player-2', extras).ownTeam?.canClaimCaptain).toBe(false);
  });

  it('exposes tiebreak eligibility to captains, teammates and spectators without manufacturing a bid', () => {
    const state = createTiebreakFixture();
    const views = createViews(dependencies());
    for (const id of ['player-1', 'player-9', 'player-10', 'player-13']) {
      const view = views.projectPlayer(state, id, extras);
      expect(view.activeQuestion).toMatchObject({ type: 'tiebreaker', roundId: null, eligibleTeamIds: ['team-3', 'team-4'], questionNumber: 1, questionCount: 5 });
      expect(view.ownTeam?.lockedBid).toEqual(state.activeQuestion!.currentAttempt.lockedBids[state.players[id]!.teamId!]?.value ?? null);
    }
  });

  it('filters tombstones, moved suggestions and stale roster references, and rejects unknown players', () => {
    const state = createBiddingFixture();
    state.players['player-2']!.removedAt = extras.serverNow;
    state.teams['team-2']!.deletedAt = extras.serverNow;
    state.players['player-10']!.teamId = 'team-4';
    state.players['player-22']!.teamId = null;
    state.players['player-21']!.isBot = true;
    const views = createViews(dependencies());
    for (const view of [views.projectDisplay(state, extras), views.projectHost(state, extras), views.projectPlayer(state, 'player-1', extras)]) {
      expect(view.players.some(player => player.id === 'player-2')).toBe(false);
      expect(view.teams.some(team => team.id === 'team-2')).toBe(false);
      expect(view.teams.flatMap(team => team.memberIds)).not.toContain('player-2');
      expect(view.teams.flatMap(team => team.memberIds)).not.toContain('player-10');
      expect(view.players.find(player => player.id === 'player-5')?.teamId).toBeNull();
      expect(view.players.find(player => player.id === 'player-21')?.isBot).toBe(true);
      expect(view.leaderboard.some(entry => entry.teamId === 'team-2')).toBe(false);
    }
    expect(views.projectPlayer(state, 'player-1', extras).ownTeam?.suggestions).toEqual([]);
    expect(views.projectPlayer(state, 'player-9', extras).ownTeam?.suggestions).toEqual([]);
    expect(views.projectPlayer(state, 'player-5', extras).ownTeam).toBeNull();
    expect(views.projectPlayer(state, 'player-22', extras).ownTeam).toBeNull();
    for (const id of ['player-2', 'missing', 'toString', '__proto__']) expect(() => views.projectPlayer(state, id, extras)).toThrow('Unknown or removed player');
  });

  it('uses only the current attempt after a rebid', () => {
    const state = createAllOverFixture();
    const active = state.activeQuestion!;
    active.earlierAttempts = [structuredClone(active.currentAttempt)];
    active.attempt = 2;
    active.stage = 'bidding';
    active.currentAttempt = { number: 2, openedAt: extras.serverNow, closedAt: null, lockedBids: {}, suggestions: {}, allOver: false };
    const view = createViews(dependencies()).projectPlayer(state, 'player-1', extras);
    expect(view.ownTeam).toMatchObject({ lockedBid: null, suggestions: [] });
    expect(view.activeQuestion).toMatchObject({ attempt: 2, lockedTeamIds: [] });
    expect(view.activeQuestion).not.toHaveProperty('allOver');
  });
});

describe('projection data and purity', () => {
  it('uses supplied leaderboard ranking, join URL and all final steps and modules', () => {
    const state = createFinishedFixture();
    const deps = trackedDependencies();
    const ranking = [{ teamId: 'team-6', totalPoints: 99, rank: 1 }];
    deps.scoring.rankLeaderboard.mockReturnValue(ranking);
    const views = createViews(deps);
    for (const step of FINAL_STEPS) {
      state.phase = 'final'; state.finalStep = step;
      for (const view of [views.projectHost(state, extras), views.projectDisplay(state, extras), views.projectPlayer(state, 'player-1', extras)]) {
        expect(view.final).toEqual({ step, awards: deps.awards.computeAwards(state), stats: deps.awards.computeGameStats(state) });
        expect(view.leaderboard).toEqual(ranking);
        expect(view.tiebreakResults).toEqual(state.tiebreakResults);
        expect(view.joinUrl).toBe(extras.joinUrl);
        expect(view.serverNow).toBe(extras.serverNow);
      }
    }
    expect(deps.scoring.rankLeaderboard).toHaveBeenCalledWith({ teams: Object.values(state.teams).map(team => ({ teamId: team.id, totalPoints: team.totalPoints })), tiebreakResults: state.tiebreakResults });
    expect(deps.awards.computeAwards).toHaveBeenCalledWith(state);
    expect(deps.awards.computeGameStats).toHaveBeenCalledWith(state);
  });

  it('does not compute final data prematurely and populates every round intro', () => {
    const state = createLobbyFixture();
    const deps = trackedDependencies();
    const views = createViews(deps);
    expect(views.projectDisplay(state, extras).round).toBeNull();
    for (const [index, round] of ROUNDS.entries()) {
      state.phase = 'round_intro'; state.cursor = { roundIndex: index, questionIndex: 0 };
      const view = views.projectDisplay(state, extras);
      expect(view.round).toEqual({ id: round.id, name: round.name, number: index + 1 });
      expect(view.activeQuestion).toBeNull(); expect(view.final).toBeNull();
    }
    expect(deps.awards.computeAwards).not.toHaveBeenCalled();
    expect(deps.awards.computeGameStats).not.toHaveBeenCalled();
    expect(deps.getLegalHostCommandTypes).not.toHaveBeenCalled();
  });

  it.each<TimerState>([
    { status: 'idle', durationMs: 12 }, { status: 'running', durationMs: 23, deadlineAt: 789 },
    { status: 'paused', durationMs: 34, remainingMs: 456 }, { status: 'expired', durationMs: 45 },
  ])('copies timer $status without runtime additions', timer => {
    const state = createBiddingFixture();
    state.activeQuestion!.timer = timer;
    poisonObjects(timer);
    const view = createViews(dependencies()).projectDisplay(state, extras);
    expect(view.activeQuestion).toHaveProperty('timer');
    expect(JSON.stringify(view)).not.toContain('leakProbe');
    if (view.activeQuestion && 'timer' in view.activeQuestion) {
      expect(view.activeQuestion.timer.status).toBe(timer.status);
      expect(view.activeQuestion.timer.durationMs).toBe(timer.durationMs);
      expect(Object.keys(view.activeQuestion.timer)).toEqual(timer.status === 'running' ? ['status', 'durationMs', 'deadlineAt'] : timer.status === 'paused' ? ['status', 'durationMs', 'remainingMs'] : ['status', 'durationMs']);
    }
  });

  it('uses media URLs and category filenames, never local paths', () => {
    const state = createBiddingFixture();
    const product = state.lineup.rounds[0].questions[0]!.product;
    const views = createViews(dependencies());
    expect(JSON.stringify(views.projectDisplay(state, extras))).toContain(`${extras.mediaBaseUrl}novelty.svg`);
    product.image = 'safe-image.jpg';
    expect(JSON.stringify(views.projectDisplay(state, { ...extras, mediaBaseUrl: '/media' }))).toContain('/media/safe-image.jpg');
    for (const image of ['/private/data/answer.jpg', '../answer.jpg', 'https://remote.invalid/answer.jpg', 'dir\\answer.jpg']) {
      product.image = image;
      expect(() => views.projectDisplay(state, extras)).toThrow('local filename');
    }
  });

  it('obtains totals through scoring and fails closed for inconsistent results/reveal progress', () => {
    const state = createCartRevealFixture();
    const deps = trackedDependencies();
    const views = createViews(deps);
    views.projectDisplay(state, extras);
    expect(deps.scoring.totalPrice).not.toHaveBeenCalled();
    state.activeQuestion!.revealProgress = { revealedItemCount: 2, totalRevealed: true };
    const view = views.projectDisplay(state, extras);
    expect(view.activeQuestion).toHaveProperty('revealedPrices.actualTotalCents', 4600);
    expect(deps.scoring.totalPrice).toHaveBeenCalledWith([{ priceCents: 1500, quantity: 2 }, { priceCents: 1600, quantity: 1 }]);
    state.activeQuestion!.stage = 'results';
    expect(() => views.projectDisplay(state, extras)).toThrow('not been committed');
    state.activeQuestion!.revealProgress.totalRevealed = false;
    expect(() => views.projectDisplay(state, extras)).toThrow('before the total');
    state.activeQuestion!.revealProgress = { revealedItemCount: 1, totalRevealed: true };
    expect(() => views.projectDisplay(state, extras)).toThrow('before every item');
    state.activeQuestion!.questionId = 'absent-question';
    expect(() => views.projectDisplay(state, extras)).toThrow('missing from the frozen lineup and history');
  });

  it('can resolve a completed question preserved only in history', () => {
    const state = createResultsFixture();
    state.lineup.rounds[0].questions.shift();
    const view = createViews(dependencies()).projectDisplay(state, extras);
    expect(view.activeQuestion?.id).toBe(state.history[0]!.questionId);
  });

  it.each(Object.entries(ROOM_FIXTURE_FACTORIES))('%s is deterministic, immutable and detached for every role', (_name, factory) => {
    const state = deepFreeze(factory());
    const before = JSON.stringify(state);
    const frozenExtras = deepFreeze(structuredClone(extras));
    const views = createViews(dependencies());
    const project = () => [views.projectHost(state, frozenExtras), views.projectDisplay(state, frozenExtras), ...Object.keys(state.players).map(id => views.projectPlayer(state, id, frozenExtras))];
    const first = project();
    expect(project()).toEqual(first);
    function collect(value: unknown, objects: Set<object>): void {
      if (value === null || typeof value !== 'object') return;
      objects.add(value); for (const child of Object.values(value)) collect(child, objects);
    }
    const inputObjects = new Set<object>(); collect(state, inputObjects); collect(frozenExtras, inputObjects);
    const outputObjects = new Set<object>(); collect(first, outputObjects);
    for (const object of outputObjects) expect(inputObjects.has(object)).toBe(false);
    first[0]!.teams[0]!.memberIds.push('output-only');
    expect(JSON.stringify(state)).toBe(before);
    expect(project()[0]!.teams[0]!.memberIds).not.toContain('output-only');
  });
});
