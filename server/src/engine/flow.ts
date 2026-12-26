import { FINAL_STEPS, ROUNDS } from '../../../shared/src/index';
import type { HostCommand, ResolvedQuestion } from '../../../shared/src/index';
import { savedCartSlots } from '../domain/invariants';
import type { ActiveQuestion, QuestionHistory, RoomState } from '../domain/room-state';
import { actualPrice, attempt, audit, currentQuestion, getTeam, leaderboard, liveTeams, notice, priceBids, questionNotice, requireRule, reviseScores } from './common';
import type { Transition } from './common';
import { nextSlot } from './legality';

function duration(state: RoomState, question: ResolvedQuestion): number {
  return state.settings.timersSeconds[question.type === 'higher_lower' ? 'higherLower' : question.type] * 1000;
}
function activate(tx: Transition, question: ResolvedQuestion, eligibleTeamIds = liveTeams(tx.state).map(team => team.id), place: 1 | 2 | 3 | null = null): void {
  requireRule(eligibleTeamIds.length > 0, 'CONFLICT', 'Create a team before beginning another question.');
  tx.state.activeQuestion = {
    questionId: question.id, stage: 'preview', attempt: 1, presentationStep: 0,
    revealProgress: { revealedItemCount: 0, totalRevealed: false },
    timer: { status: 'idle', durationMs: duration(tx.state, question) },
    currentAttempt: attempt(), earlierAttempts: [], eligibleTeamIds, tiebreakPlace: place,
  };
  tx.state.phase = 'question';
}
function openBidding(tx: Transition, milliseconds: number): void {
  const active = tx.state.activeQuestion!;
  active.stage = 'bidding';
  active.currentAttempt.openedAt ??= tx.context.now;
  active.currentAttempt.closedAt = null;
  active.currentAttempt.allOver = false;
  active.timer = { status: 'running', durationMs: milliseconds, deadlineAt: tx.context.now + milliseconds };
  questionNotice(tx, 'bidding.opened');
}
export function closeBidding(tx: Transition): void {
  const active = tx.state.activeQuestion!;
  const question = currentQuestion(tx.state);
  active.stage = 'closed';
  active.timer = { status: 'expired', durationMs: active.timer.durationMs };
  active.currentAttempt.closedAt = tx.context.now;
  active.currentAttempt.allOver = question.type !== 'higher_lower' && question.type !== 'tiebreaker' && tx.scoring.isAllOver(priceBids(active), actualPrice(question, tx.scoring));
  questionNotice(tx, 'bidding.closed');
}
function historyEntry(tx: Transition, active: ActiveQuestion, question: ResolvedQuestion): QuestionHistory {
  return {
    questionId: question.id, question: structuredClone(question), roundId: question.type === 'tiebreaker' ? null : tx.state.lineup.rounds[tx.state.cursor!.roundIndex]!.id,
    eligibleTeamIds: [...active.eligibleTeamIds], attempts: structuredClone([...active.earlierAttempts, active.currentAttempt]), finalAttempt: active.attempt,
    invalidated: false, invalidatedAt: null, completedAt: tx.context.now, resultSetId: null, results: [], leaderboardAfter: [],
  };
}
function scoreQuestion(tx: Transition): void {
  const { state, context, scoring } = tx;
  const active = state.activeQuestion!;
  const question = currentQuestion(state);
  const history = historyEntry(tx, active, question);
  requireRule(!state.history.some(entry => entry.questionId === question.id), 'CONFLICT', 'This question has already been recorded.');
  if (question.type === 'tiebreaker') {
    state.tiebreakResults.push({ id: context.nextId('tiebreak'), questionId: question.id, attempt: 1, scoreRevision: state.scoreRevision, place: active.tiebreakPlace!, teamIds: [...active.eligibleTeamIds], entries: scoring.rankTiebreak({ teamIds: active.eligibleTeamIds, bids: priceBids(active), actualCents: actualPrice(question, scoring) }), completedAt: context.now });
  } else {
    history.resultSetId = context.nextId('result');
    history.results = question.type === 'higher_lower'
      ? scoring.scoreHigherLower({ teamIds: active.eligibleTeamIds, bids: Object.values(active.currentAttempt.lockedBids).flatMap(bid => bid.value.kind === 'choice' ? [{ teamId: bid.teamId, choice: bid.value.choice }] : []), actualCents: question.product.priceCents, proposedPriceCents: question.proposedPriceCents, correctPoints: state.settings.scoring.higherLowerCorrect })
      : scoring.scoreClosest({ teamIds: active.eligibleTeamIds, bids: priceBids(active), actualCents: actualPrice(question, scoring), rules: question.type === 'showcase' ? state.settings.scoring.showcase : state.settings.scoring.standard });
    for (const result of history.results) state.scoreLedger.push({ id: context.nextId('score'), teamId: result.teamId, points: result.points, createdAt: context.now, void: false, voidReason: null, source: { kind: 'question', questionId: question.id, attempt: active.attempt, resultSetId: history.resultSetId } });
    reviseScores(state);
  }
  history.leaderboardAfter = leaderboard(state, scoring);
  state.history.push(history);
  active.stage = 'results';
  questionNotice(tx, 'scores.updated');
}
/** Clearing a tiebreak must not make the retained last official cursor playable again. */
function clearTiebreak(state: RoomState): void {
  state.activeQuestion = null;
  if (state.phase !== 'final' && state.phase !== 'ended') state.phase = 'leaderboard';
  if (state.cursor) {
    const slot = state.lineup.rounds[state.cursor.roundIndex]!.questions[state.cursor.questionIndex];
    if (slot && state.history.some(history => history.questionId === slot.id)) state.cursor.questionIndex++;
  }
}
function invalidate(tx: Transition, replaceWithBackup: boolean): void {
  const { state, context } = tx;
  const active = state.activeQuestion!;
  const question = currentQuestion(state);
  if (active.stage === 'bidding') closeBidding(tx);
  let history = state.history.find(entry => entry.questionId === question.id);
  if (!history) { history = historyEntry(tx, active, question); state.history.push(history); }
  history.invalidated = true;
  history.invalidatedAt = context.now;
  for (const event of state.scoreLedger) if (event.source.kind === 'question' && event.source.questionId === question.id && !event.void) {
    event.void = true; event.voidReason = 'Question invalidated by host.';
  }
  audit(tx, 'question.invalidate', 'Question invalidated by host.', { kind: 'question', questionId: question.id });
  reviseScores(state);
  questionNotice(tx, 'scores.updated');
  notice(tx, { type: 'leaderboard.shown' });
  if (question.type === 'tiebreaker') { clearTiebreak(state); return; }
  const round = state.lineup.rounds[state.cursor!.roundIndex]!;
  if (round.type === 'cart') state.cartSlots ??= savedCartSlots(state);
  round.questions.splice(state.cursor!.questionIndex, 1);
  const backupIndex = replaceWithBackup ? state.lineup.backups.findIndex(backup => backup.type === question.type) : -1;
  if (backupIndex >= 0) {
    const [backup] = state.lineup.backups.splice(backupIndex, 1);
    const list: ResolvedQuestion[] = round.questions;
    list.splice(state.cursor!.questionIndex, 0, backup!);
  }
  state.activeQuestion = null;
  state.phase = 'leaderboard';
}
function reset(tx: Transition, keepRoster: boolean): void {
  const { state } = tx;
  // Invalidation removes official slots. Restore enough withdrawn questions for a
  // complete lobby, preserving the host's current order and replacement choices.
  for (const [index, round] of state.lineup.rounds.entries()) {
    const removed = state.history.filter(history => history.invalidated && history.roundId === round.id && !round.questions.some(question => question.id === history.questionId)).map(history => history.question);
    const list: ResolvedQuestion[] = round.questions;
    const count = round.type === 'cart' ? savedCartSlots(state) : ROUNDS[index]!.count;
    while (list.length < count) {
      const restored = removed.shift();
      requireRule(restored, 'CONFLICT', 'The lineup cannot be restored; reload it before playing again.');
      list.push(structuredClone(restored));
    }
    for (const question of removed) if (question.type !== 'tiebreaker') state.lineup.backups.push(structuredClone(question));
  }
  if (keepRoster) {
    for (const team of Object.values(state.teams)) team.totalPoints = 0;
    for (const player of Object.values(state.players)) player.rejoin = null;
  } else { state.players = {}; state.teams = {}; }
  state.phase = 'lobby'; state.registrationOpen = true; state.cursor = null; state.activeQuestion = null;
  state.history = []; state.scoreLedger = []; state.scoreRevision = 0; state.tiebreakResults = []; state.finalStep = null;
  // Receipts survive resets: a delayed game.start or score.adjust must never replay.
  audit(tx, 'game.reset', keepRoster ? 'Game reset with roster retained.' : 'Game reset with roster cleared.');
  notice(tx, { type: 'registration.opened' });
}
export function applyFlow(tx: Transition, command: HostCommand): void {
  const { state, context } = tx;
  const active = state.activeQuestion;
  switch (command.type) {
    case 'game.start': {
      const teams = liveTeams(state);
      requireRule(teams.filter(team => team.memberIds.length).length >= 2, 'CONFLICT', 'At least two non-empty teams are required.');
      for (const team of teams) if (!team.memberIds.length) { team.deletedAt = context.now; notice(tx, { type: 'team.updated', teamId: team.id }); }
      if (state.registrationOpen) notice(tx, { type: 'registration.locked' });
      state.registrationOpen = false; state.phase = 'round_intro'; state.cursor = { roundIndex: 0, questionIndex: 0 };
      notice(tx, { type: 'game.started' });
      notice(tx, { type: 'round.started', roundId: 'round1' });
      return;
    }
    case 'round.begin': activate(tx, state.lineup.rounds[state.cursor!.roundIndex]!.questions[state.cursor!.questionIndex]!); return;
    case 'question.present': active!.stage = 'presenting'; questionNotice(tx, 'question.presented'); return;
    case 'question.presentNext': active!.presentationStep++; questionNotice(tx, 'question.presented'); return;
    case 'bidding.open': openBidding(tx, duration(state, currentQuestion(state))); return;
    case 'timer.pause': {
      const timer = active!.timer;
      if (timer.status === 'running') active!.timer = { status: 'paused', durationMs: timer.durationMs, remainingMs: Math.max(0, timer.deadlineAt - context.now) };
      return;
    }
    case 'timer.resume': {
      const timer = active!.timer;
      if (timer.status === 'paused') active!.timer = { status: 'running', durationMs: timer.durationMs, deadlineAt: context.now + timer.remainingMs };
      return;
    }
    case 'timer.extend': {
      const timer = active!.timer;
      const ms = (command.seconds ?? state.settings.extendSeconds) * 1000;
      timer.durationMs += ms;
      if (timer.status === 'running') timer.deadlineAt += ms;
      if (timer.status === 'paused') timer.remainingMs += ms;
      return;
    }
    case 'bidding.close': closeBidding(tx); return;
    case 'bidding.reopen': openBidding(tx, (command.seconds ?? state.settings.reopenSeconds) * 1000); return;
    case 'bid.unlock': {
      getTeam(state, command.teamId);
      requireRule(active!.eligibleTeamIds.includes(command.teamId), 'NOT_ELIGIBLE', 'This team is not eligible for the current question.');
      delete active!.currentAttempt.lockedBids[command.teamId];
      active!.currentAttempt.allOver = false;
      return;
    }
    case 'bids.reveal': active!.stage = 'bids_revealed'; questionNotice(tx, 'bids.revealed'); return;
    case 'rebid.start':
      active!.earlierAttempts.push(active!.currentAttempt); active!.attempt = 2; active!.currentAttempt = attempt(2);
      openBidding(tx, duration(state, currentQuestion(state))); return;
    case 'price.reveal':
      active!.stage = 'price_reveal';
      if (!('items' in currentQuestion(state))) active!.revealProgress = { revealedItemCount: 1, totalRevealed: true };
      questionNotice(tx, 'price.revealed'); return;
    case 'price.revealNext': {
      const question = currentQuestion(state);
      if ('items' in question && active!.revealProgress.revealedItemCount < question.items.length) active!.revealProgress.revealedItemCount++;
      else active!.revealProgress.totalRevealed = true;
      questionNotice(tx, 'price.revealed'); return;
    }
    case 'results.show': scoreQuestion(tx); return;
    case 'leaderboard.show': state.phase = 'leaderboard'; notice(tx, { type: 'leaderboard.shown' }); return;
    case 'game.next': {
      const slot = nextSlot(state)!;
      const changedRound = slot.roundIndex !== state.cursor!.roundIndex;
      state.cursor = slot;
      if (changedRound) {
        state.activeQuestion = null; state.phase = 'round_intro';
        notice(tx, { type: 'round.started', roundId: state.lineup.rounds[slot.roundIndex]!.id });
      } else activate(tx, state.lineup.rounds[slot.roundIndex]!.questions[slot.questionIndex]!);
      return;
    }
    case 'question.invalidate': invalidate(tx, command.replaceWithBackup); return;
    case 'score.adjust': {
      getTeam(state, command.teamId);
      requireRule(!active?.tiebreakPlace || active.stage === 'results', 'CONFLICT', 'Finish or invalidate the running tiebreak before adjusting scores.');
      state.scoreLedger.push({ id: context.nextId('score'), teamId: command.teamId, points: command.deltaPoints, createdAt: context.now, void: false, voidReason: null, source: { kind: 'adjustment', reason: command.reason, commandId: command.commandId } });
      audit(tx, command.type, command.reason, { kind: 'team', teamId: command.teamId });
      reviseScores(state);
      if (active) questionNotice(tx, 'scores.updated');
      notice(tx, { type: 'team.updated', teamId: command.teamId });
      if (active && currentQuestion(state).type === 'tiebreaker') {
        const previousPhase = state.phase;
        clearTiebreak(state);
        if (previousPhase === 'question') notice(tx, { type: 'leaderboard.shown' });
      }
      return;
    }
    case 'tiebreaker.start': {
      const standings = leaderboard(state, tx.scoring);
      const group = standings.filter(entry => entry.rank <= command.place && command.place < entry.rank + standings.filter(other => other.rank === entry.rank).length);
      requireRule(group.length >= 2, 'NOT_ELIGIBLE', 'There is no unresolved tie occupying that prize place.');
      const question = state.lineup.tiebreakers.find(question => !state.history.some(history => history.questionId === question.id));
      requireRule(question, 'NOT_FOUND', 'No unused tiebreaker questions remain.');
      activate(tx, question, group.map(entry => entry.teamId), command.place);
      return;
    }
    case 'final.start': state.phase = 'final'; state.finalStep = 'intro'; return;
    case 'final.next': {
      const ranks = new Set(leaderboard(state, tx.scoring).map(entry => entry.rank));
      const remaining = FINAL_STEPS.slice(FINAL_STEPS.indexOf(state.finalStep!) + 1);
      state.finalStep = remaining.find(step => step === 'awards' || step === 'standings' || ranks.has(step === 'third' ? 3 : step === 'second' ? 2 : 1))!;
      return;
    }
    case 'game.end':
      if (active?.stage === 'bidding') closeBidding(tx);
      state.phase = 'ended';
      if (state.registrationOpen) { state.registrationOpen = false; notice(tx, { type: 'registration.locked' }); }
      notice(tx, { type: 'game.completed' }); return;
    case 'game.reset': reset(tx, command.keepRoster); return;
    default: throw new Error(`Unexpected flow command: ${command.type}`);
  }
}
