import type { BidValue, ExportJsonResponse, LockedAnswer, ResolvedQuestion, TeamQuestionResult } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';

function cell(value: string | number | boolean | null): string {
  let text = value === null ? '' : String(value);
  if (/^[\s\p{Cc}\p{Cf}]*[=+@-]/u.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}
const answer = (value: BidValue | undefined) => value?.kind === 'price' ? value.amountCents : value?.choice ?? '';
const actualPrice = (question: ResolvedQuestion) => 'items' in question
  ? question.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0)
  : question.product.priceCents;

export function exportCsv({ room, scoreLedger }: ExportJsonResponse, state: Readonly<RoomState>): string {
  const lines: string[] = [];
  const row = (...values: (string | number | boolean | null)[]) => lines.push(values.map(cell).join(','));
  const name = (id: string) => room.teams.find(team => team.id === id)?.name ?? state.teams[id]?.name ?? id;
  row('Final standings');
  row('Rank', 'Team', 'Points');
  for (const entry of room.leaderboard) row(entry.rank, name(entry.teamId), entry.totalPoints);
  row();
  row('Per-question answers (all prices in cents)');
  row('Question', 'Type', 'Product or bundle', 'Attempt', 'Team', 'Answer', 'Actual price (cents)', 'Points', 'Invalidated', 'Status');
  const questionRows = (question: ResolvedQuestion, attempt: number, bids: LockedAnswer[], teamIds: string[], results: TeamQuestionResult[] | null, invalidated: boolean, status: string) => {
    for (const teamId of teamIds) {
      row(question.id, question.type, 'items' in question ? question.title : question.product.name, attempt,
        name(teamId), answer(bids.find(bid => bid.teamId === teamId)?.value), actualPrice(question),
        invalidated ? 0 : results?.find(result => result.teamId === teamId)?.points ?? 0, invalidated, status);
    }
  };
  for (const history of room.history) {
    const persisted = state.history.find(item => item.questionId === history.question.id);
    if (!persisted) throw new Error('Export snapshot is missing question history');
    const teamIds = persisted.eligibleTeamIds;
    const finalAttempt = Math.max(...history.attempts.map(attempt => attempt.attempt));
    for (const attempt of history.attempts) questionRows(history.question, attempt.attempt, attempt.bids, teamIds,
      attempt.attempt === finalAttempt ? history.results : null, history.invalidated,
      history.invalidated ? 'Invalidated' : attempt.attempt === finalAttempt ? 'Final attempt' : 'Superseded attempt');
  }
  const active = room.activeQuestion;
  if (active && !room.history.some(history => history.question.id === active.question.id)) {
    const persisted = state.activeQuestion;
    if (persisted?.questionId === active.question.id) {
      for (const attempt of persisted.earlierAttempts) questionRows(active.question, attempt.number, Object.values(attempt.lockedBids), active.eligibleTeamIds, null, false, 'Superseded attempt');
    }
    questionRows(active.question, active.attempt, active.lockedBids, active.eligibleTeamIds, active.results, false, active.stage);
  }
  row();
  row('Manual adjustments');
  row('Team', 'Points', 'Reason', 'Voided', 'Timestamp (epoch ms)');
  for (const event of scoreLedger) if (event.questionId === null) row(name(event.teamId), event.points, event.reason, event.void, event.createdAt);
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
