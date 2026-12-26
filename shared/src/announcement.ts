import { dialogue, priceLine } from './dialogue';
import type { DisplayView } from './views';

/** A room revision can change while the AI speaks. Recheck the actual public
 * words, including when the same revealed result carries over to standings. */
export function canFinishAnnouncement(start: DisplayView, current: DisplayView, text: string): boolean {
  if (current.roomCode !== start.roomCode || current.version < start.version) return false;
  if (start.phase === 'final') {
    return current.phase === 'final' && current.final?.step === start.final?.step && dialogue(current) === text;
  }
  const was = start.activeQuestion;
  const now = current.activeQuestion;
  if (start.phase !== 'question' || !was || !now || was.id !== now.id || was.attempt !== now.attempt) return false;
  if (current.phase !== 'question' && current.phase !== 'leaderboard') return false;
  if (now.stage === 'results') {
    if (was.stage === 'price_reveal') {
      return priceLine(now.type, now.revealedPrices.actualTotalCents, now.revealedPrices.higherLowerAnswer) === text;
    }
    return was.stage === 'results' && dialogue({ ...current, phase: 'question' }) === text;
  }
  return current.phase === 'question' && was.stage === now.stage && dialogue(current) === text;
}
