import { expect, it } from 'vitest';
import type { RoomState } from '../domain/room-state';
import { validateRoom } from '../persistence/room-validation';
import { createCartRevealFixture, createFixtureLineup, createLobbyFixture } from '../testing/fixtures';
import { checkedCreate, harness, success } from './test-support';

function legacyRoom(state: RoomState): RoomState {
  delete state.cartSlots;
  const [reserve] = state.lineup.rounds[1].questions.splice(3);
  state.lineup.backups.push(reserve!);
  validateRoom(state);
  return state;
}

it('keeps a saved three-cart lobby editable but requires five carts for creation and reload', () => {
  const saved = legacyRoom(createLobbyFixture());
  const h = harness(saved);
  const { roomCode, settings, lineup } = saved;
  expect(checkedCreate(h.engine, { roomCode, settings, lineup }, h.clock.context())).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  expect(h.host({ type: 'lineup.reload' }, { reloadedLineup: lineup })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  success(h.host({ type: 'lineup.move', questionId: lineup.rounds[1].questions[0]!.id, toIndex: 2 }));
  const edited = h.state.lineup;
  success(h.host({ type: 'game.start' }));
  success(h.host({ type: 'game.reset', keepRoster: true }));
  expect(h.state.lineup).toEqual(edited);
  success(h.host({ type: 'lineup.reload' }, { reloadedLineup: createFixtureLineup() }));
  expect(h.state.lineup.rounds[1].questions).toHaveLength(5);
  const truncated = structuredClone(h.state);
  truncated.lineup.rounds[1].questions.splice(3);
  expect(() => validateRoom(truncated)).toThrow(/wrong question count/);
});

it('resumes an old cart round, advances past three slots and resets an ended save after both reserves were used', () => {
  const h = harness(legacyRoom(createCartRevealFixture()));
  for (const replaceWithBackup of [true, true, false, false, false]) {
    success(h.host({ type: 'question.invalidate', replaceWithBackup }));
    success(h.host({ type: 'game.next' }));
  }
  expect(h.state.cursor).toEqual({ roundIndex: 2, questionIndex: 0 });
  success(h.host({ type: 'game.end' }));
  const ended = structuredClone(h.state);
  validateRoom(ended);
  success(h.host({ type: 'game.reset', keepRoster: false }));
  expect(h.state.lineup.rounds[1].questions).toHaveLength(3);
  expect(h.state.lineup.backups.filter(question => question.type === 'cart')).toHaveLength(2);
  validateRoom(h.state);
});

it('restores five carts when a current game has three remaining after two withdrawals', () => {
  const h = harness(createCartRevealFixture());
  for (let i = 0; i < 2; i++) {
    success(h.host({ type: 'question.invalidate', replaceWithBackup: false }));
    success(h.host({ type: 'game.next' }));
  }
  expect(h.state.lineup.rounds[1].questions).toHaveLength(3);
  success(h.host({ type: 'game.reset', keepRoster: true }));
  expect(h.state.lineup.rounds[1].questions).toHaveLength(5);
});
