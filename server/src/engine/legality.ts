import { hostCommandSchema } from '../../../shared/src/index';
import type { HostCommand } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';
import { currentQuestion } from './common';

export function finishedOfficial(state: Readonly<RoomState>): boolean {
  return state.lineup.rounds.every(round => round.questions.every(question => state.history.some(history => history.questionId === question.id)));
}
/** An invalidation leaves the cursor at the slot that should be played next. */
export function nextSlot(state: Readonly<RoomState>): { roundIndex: number; questionIndex: number } | null {
  if (!state.cursor) return null;
  let { roundIndex, questionIndex } = state.cursor;
  const slot = state.lineup.rounds[roundIndex]?.questions[questionIndex];
  if (slot && state.history.some(history => history.questionId === slot.id)) questionIndex++;
  for (; roundIndex < state.lineup.rounds.length; roundIndex++, questionIndex = 0) {
    if (questionIndex < state.lineup.rounds[roundIndex]!.questions.length) return { roundIndex, questionIndex };
  }
  return null;
}
export function legalHostType(state: Readonly<RoomState>, type: HostCommand['type']): boolean {
  const active = state.activeQuestion;
  const stage = state.phase === 'question' ? active?.stage : undefined;
  const completed = stage === 'results' || state.phase === 'leaderboard';
  switch (type) {
    case 'settings.update': case 'registration.set': case 'team.create': case 'team.rename': case 'team.delete':
    case 'player.move': case 'player.remove': case 'player.rename': case 'captain.set': case 'player.issueRejoin':
    case 'display.reload': case 'game.reset': return true;
    case 'lineup.reload': case 'lineup.move': case 'lineup.reorder': case 'lineup.swap': case 'lineup.editProduct': case 'lineup.editQuestion':
    case 'game.start': return state.phase === 'lobby';
    case 'round.begin': return state.phase === 'round_intro';
    case 'question.present': return stage === 'preview';
    case 'question.presentNext': {
      if (stage !== 'presenting') return false;
      const question = currentQuestion(state);
      return question.type === 'showcase' && active!.presentationStep < question.items.length;
    }
    case 'bidding.open': {
      if (stage !== 'presenting') return false;
      const question = currentQuestion(state);
      return question.type !== 'showcase' || active!.presentationStep === question.items.length;
    }
    case 'timer.pause': return stage === 'bidding' && active?.timer.status === 'running';
    case 'timer.resume': return stage === 'bidding' && active?.timer.status === 'paused';
    case 'timer.extend': case 'bidding.close': case 'bid.unlock': return stage === 'bidding';
    case 'bidding.reopen': case 'bids.reveal': return stage === 'closed';
    case 'rebid.start': return (stage === 'closed' || stage === 'bids_revealed') && active?.attempt === 1 && active.currentAttempt.allOver;
    case 'price.reveal': return stage === 'bids_revealed';
    case 'price.revealNext': return stage === 'price_reveal' && !active?.revealProgress.totalRevealed;
    case 'results.show': return stage === 'price_reveal' && active?.revealProgress.totalRevealed === true;
    case 'leaderboard.show': return stage === 'results';
    case 'game.next': return completed && nextSlot(state) !== null;
    case 'question.invalidate': return !!active && (state.phase === 'question' || state.phase === 'leaderboard');
    case 'score.adjust': return state.phase !== 'lobby';
    case 'tiebreaker.start': return completed;
    case 'final.start': return completed && finishedOfficial(state);
    case 'final.next': return state.phase === 'final' && state.finalStep !== 'standings';
    case 'game.end': return state.phase !== 'ended';
  }
}
export function getLegalHostCommandTypes(state: Readonly<RoomState>): HostCommand['type'][] {
  return hostCommandSchema.options.map(option => option.shape.type.value).filter(type => legalHostType(state, type));
}
