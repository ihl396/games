import { describe, expect, it } from 'vitest';
import { defaultGameSettings } from '../../../shared/src/index';
import { createFixtureLineup, createLobbyFixture } from '../testing/fixtures';
import { createTestContext } from '../testing/context';
import { createEngine } from './index';
import { questions } from './common';
import { referenceScoring } from './reference-scoring';
import { advanceToBidding, checkedCreate, freeze, harness, success } from './test-support';

describe('creation and lobby editing', () => {
  it('owns a detached valid snapshot and rejects invalid room setup', () => {
    const engine = createEngine({ scoring: referenceScoring() });
    const input = freeze({ roomCode: ' abc234 ', settings: defaultGameSettings(), lineup: createFixtureLineup() });
    const context = createTestContext().context();
    const result = success(checkedCreate(engine, input, context));
    expect(result.state.roomCode).toBe('ABC234');
    expect(result.state.settings).not.toBe(input.settings);
    expect(result.state.lineup).not.toBe(input.lineup);
    expect(result.state).toMatchObject({ createdAt: context.now, updatedAt: context.now, lastSavedAt: context.now, version: 1, scoreRevision: 0, phase: 'lobby' });
    expect(checkedCreate(engine, { ...input, roomCode: 'INVALID' }, context)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const invalid = structuredClone(input);
    invalid.lineup.rounds[0].questions.pop();
    expect(checkedCreate(engine, invalid, context)).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
  });

  it('updates settings shallowly with capacity and lobby-only constraints', () => {
    const h = harness(createLobbyFixture());
    expect(h.host({ type: 'settings.update', patch: { maxTeams: 5 } })).toMatchObject({ ok: false, error: { code: 'TEAM_LIMIT_REACHED' } });
    expect(h.host({ type: 'settings.update', patch: { teamCapacity: 3 } })).toMatchObject({ ok: false, error: { code: 'TEAM_FULL' } });
    success(h.host({ type: 'settings.update', patch: { maxTeams: 8, teamCapacity: 5, scoring: { standard: { exact: 201, places: [101, 61, 31] }, showcase: { exact: 601, places: [301, 181, 91] }, higherLowerCorrect: 51 } } }));
    advanceToBidding(h);
    expect(h.host({ type: 'settings.update', patch: { maxTeams: 9 } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    const settings = defaultGameSettings();
    success(h.host({ type: 'settings.update', patch: { timersSeconds: { ...settings.timersSeconds, single: 60 }, extendSeconds: 10, reopenSeconds: 20, bidGraceMs: 1000, prizes: settings.prizes, audio: { muted: true, volume: 0.3 }, publicBaseUrl: 'https://example.invalid/party' } }));
    expect(h.state.settings.audio).toEqual({ muted: true, volume: 0.3 });
    expect(h.state.settings.scoring.standard.exact).toBe(201);
    expect(h.state.activeQuestion!.timer.durationMs).toBe(30000);
  });

  it('reorders within a round, swaps same-type backups, edits the room copy and reloads', () => {
    const h = harness(createLobbyFixture());
    const first = h.state.lineup.rounds[0].questions[0]!;
    success(h.host({ type: 'lineup.move', questionId: first.id, toIndex: 4 }));
    expect(h.state.lineup.rounds[0].questions[4]!.id).toBe(first.id);
    expect(h.host({ type: 'lineup.move', questionId: first.id, toIndex: 5 })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(h.host({ type: 'lineup.swap', questionId: first.id, backupQuestionId: h.state.lineup.backups[1]!.id })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const backup = h.state.lineup.backups[0]!;
    success(h.host({ type: 'lineup.swap', questionId: first.id, backupQuestionId: backup.id }));
    expect(h.state.lineup.rounds[0].questions[4]!.id).toBe(backup.id);
    expect(h.state.lineup.backups[0]!.id).toBe(first.id);
    success(h.host({ type: 'lineup.editProduct', productId: first.product.id, patch: { priceCents: 1234, name: 'Edited item' } }));
    expect(h.state.lineup.backups[0]).toMatchObject({ product: { priceCents: 1234, name: 'Edited item' } });
    const choice = h.state.lineup.rounds[2].questions[0]!;
    expect(h.host({ type: 'lineup.editQuestion', questionId: choice.id, patch: { proposedPriceCents: choice.product.priceCents } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(h.host({ type: 'lineup.editProduct', productId: choice.product.id, patch: { priceCents: choice.proposedPriceCents } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    success(h.host({ type: 'lineup.editQuestion', questionId: choice.id, patch: { proposedPriceCents: 99 } }));
    const cart = h.state.lineup.rounds[1].questions[0]!;
    success(h.host({ type: 'lineup.editQuestion', questionId: cart.id, patch: { title: 'New cart', subtitle: null } }));
    expect(h.host({ type: 'lineup.editQuestion', questionId: first.id, patch: { title: 'Wrong type' } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(h.host({ type: 'lineup.editQuestion', questionId: cart.id, patch: { proposedPriceCents: 99 } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(h.host({ type: 'lineup.editProduct', productId: cart.items[0]!.product.id, patch: { priceCents: Number.MAX_SAFE_INTEGER } })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(h.host({ type: 'lineup.reload' })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    const reloadedLineup = freeze(createFixtureLineup());
    success(h.host({ type: 'lineup.reload' }, { reloadedLineup }));
    expect(h.state.lineup).toEqual(reloadedLineup);
    advanceToBidding(h);
    for (const command of [
      { type: 'lineup.reload' }, { type: 'lineup.move', questionId: first.id, toIndex: 1 },
      { type: 'lineup.swap', questionId: first.id, backupQuestionId: backup.id },
      { type: 'lineup.editProduct', productId: first.product.id, patch: { priceCents: 100 } },
      { type: 'lineup.editQuestion', questionId: cart.id, patch: { title: 'Too late' } },
    ] as const) expect(h.host(command, { reloadedLineup })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
  });

  it('commits a whole order once and restores the previous order without reverting edits', () => {
    const h = harness(createLobbyFixture());
    const previous = questions(h.state).map(q => q.id);
    const edited = h.state.lineup.rounds[0].questions[0]!.product;
    const lineup = structuredClone(h.state.lineup);
    for (const round of lineup.rounds) round.questions.reverse();
    const substitute = lineup.backups.find(q => q.type === 'single')!;
    lineup.backups[lineup.backups.indexOf(substitute)] = lineup.rounds[0].questions[0]!;
    lineup.rounds[0].questions[0] = substitute;
    lineup.backups.reverse();
    lineup.tiebreakers.reverse();
    const command = {
      type: 'lineup.reorder' as const, commandId: 'deal-1',
      questionIds: questions({ ...h.state, lineup }).map(q => q.id),
    };
    const version = h.state.version;
    success(h.host(command));
    expect(h.state.version).toBe(version + 1);
    expect(h.state.lineup).toEqual(lineup);
    expect(success(h.host(command)).changed).toBe(false);
    success(h.host({ type: 'lineup.editProduct', productId: edited.id, patch: { priceCents: 1357 } }));
    success(h.host({ type: 'lineup.reorder', questionIds: previous }));
    expect(questions(h.state).map(q => q.id)).toEqual(previous);
    expect(h.state.lineup.rounds[0].questions[0]!.product.priceCents).toBe(1357);
    advanceToBidding(h);
    expect(h.host({ type: 'lineup.reorder', questionIds: previous })).toMatchObject({ ok: false, error: { code: 'INVALID_STATE' } });
  });

  it('rejects incomplete, duplicate, foreign and wrong-type orders without applying any part', () => {
    const initial = createLobbyFixture();
    const h = harness(initial);
    const order = questions(h.state).map(q => q.id);
    const swap = (a: number, b: number) => {
      const ids = order.slice();
      [ids[a], ids[b]] = [ids[b]!, ids[a]!];
      return ids;
    };
    for (const questionIds of [
      order.slice(1), [...order, 'extra'], [...order.slice(0, -1), order[0]!], [...order.slice(0, -1), 'unknown'],
      swap(0, initial.lineup.rounds[0].questions.length), swap(order.length - 1, order.length - 1 - initial.lineup.tiebreakers.length),
    ]) {
      expect(h.host({ type: 'lineup.reorder', questionIds })).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
      expect(h.state).toBe(initial);
    }
  });
});
