import { gameSettingsSchema, LOBBY_ONLY_SETTINGS, ROUNDS } from '../../../shared/src/index';
import type { HostCommand, ResolvedQuestion } from '../../../shared/src/index';
import { assertRoomStateInvariants } from '../domain/invariants';
import type { RoomState } from '../domain/room-state';
import { liveTeams, questions, requireRule } from './common';
import type { Transition } from './common';

export function validateSetup(state: RoomState): void {
  try { assertRoomStateInvariants(state); } catch (error) {
    requireRule(false, 'BAD_REQUEST', error instanceof Error ? error.message : 'Invalid room setup.');
  }
}
export function updateSettings(tx: Transition, command: Extract<HostCommand, { type: 'settings.update' }>): void {
  requireRule(tx.state.phase === 'lobby' || !LOBBY_ONLY_SETTINGS.some(key => command.patch[key] !== undefined), 'FORBIDDEN', 'These settings can be changed only in the lobby.');
  const settings = gameSettingsSchema.parse({ ...tx.state.settings, ...Object.fromEntries(Object.entries(command.patch).filter(([, value]) => value !== undefined)) });
  requireRule(liveTeams(tx.state).length <= settings.maxTeams, 'TEAM_LIMIT_REACHED', 'The new limit is smaller than the current roster.');
  requireRule(Object.values(tx.state.teams).every(team => team.memberIds.length <= settings.teamCapacity), 'TEAM_FULL', 'The new capacity is smaller than a current team.');
  tx.state.settings = settings;
}
export function editLineup(tx: Transition, command: Extract<HostCommand, { type: `lineup.${string}` }>): void {
  const { state, context } = tx;
  switch (command.type) {
    case 'lineup.reload':
      requireRule(context.reloadedLineup, 'BAD_REQUEST', 'A resolved lineup is required.');
      state.lineup = structuredClone(context.reloadedLineup);
      state.cartSlots = ROUNDS[1].count;
      break;
    case 'lineup.reorder': {
      // Use only the room's existing questions, including their latest edits.
      const remaining = new Map(questions(state).map(question => [question.id, question]));
      const { questionIds } = command;
      requireRule(questionIds.length === remaining.size, 'BAD_REQUEST', 'The order must include every room question.');
      let position = 0;
      function fill(slots: ResolvedQuestion[], type: ResolvedQuestion['type'] | 'backup') {
        for (let i = 0; i < slots.length; i++) {
          const question = remaining.get(questionIds[position++]!);
          requireRule(question, 'BAD_REQUEST', 'The order contains an unknown or repeated question.');
          requireRule(type === 'backup' ? question.type !== 'tiebreaker' : question.type === type,
            'BAD_REQUEST', 'A question does not match its destination round.');
          remaining.delete(question.id);
          slots[i] = question;
        }
      }
      for (const round of state.lineup.rounds) fill(round.questions, round.type);
      fill(state.lineup.backups, 'backup');
      fill(state.lineup.tiebreakers, 'tiebreaker');
      break;
    }
    case 'lineup.move': {
      const round = state.lineup.rounds.find(round => round.questions.some(question => question.id === command.questionId));
      requireRule(round, 'NOT_FOUND', 'Official question not found.');
      requireRule(command.toIndex < round.questions.length, 'BAD_REQUEST', 'The destination must be within the same round.');
      const source = round.questions.findIndex(question => question.id === command.questionId);
      // The moved question stays in its already type-checked round.
      const list: ResolvedQuestion[] = round.questions;
      const [question] = list.splice(source, 1);
      list.splice(command.toIndex, 0, question!);
      break;
    }
    case 'lineup.swap': {
      const round = state.lineup.rounds.find(round => round.questions.some(question => question.id === command.questionId));
      const backupIndex = state.lineup.backups.findIndex(question => question.id === command.backupQuestionId);
      requireRule(round && backupIndex >= 0, 'NOT_FOUND', 'Official question or backup not found.');
      const backup = state.lineup.backups[backupIndex]!;
      requireRule(backup.type === round.type, 'BAD_REQUEST', 'The backup must have the same question type.');
      const index = round.questions.findIndex(question => question.id === command.questionId);
      const list: Exclude<ResolvedQuestion, { type: 'tiebreaker' }>[] = round.questions;
      state.lineup.backups[backupIndex] = list[index]!;
      list[index] = backup;
      break;
    }
    case 'lineup.editProduct': {
      const product = questions(state).flatMap(question => 'items' in question ? question.items.map(item => item.product) : [question.product]).find(product => product.id === command.productId);
      requireRule(product, 'NOT_FOUND', 'Product not found.');
      Object.assign(product, structuredClone(command.patch));
      break;
    }
    case 'lineup.editQuestion': {
      const question = questions(state).find(question => question.id === command.questionId);
      requireRule(question, 'NOT_FOUND', 'Question not found.');
      requireRule(command.patch.proposedPriceCents === undefined || question.type === 'higher_lower', 'BAD_REQUEST', 'Only higher/lower questions have a proposed price.');
      requireRule((command.patch.title === undefined && command.patch.subtitle === undefined) || 'items' in question, 'BAD_REQUEST', 'Only bundles have a title or subtitle.');
      Object.assign(question, structuredClone(command.patch));
      break;
    }
  }
  validateSetup(state);
}
