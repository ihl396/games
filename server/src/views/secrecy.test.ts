import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { gameSettingsSchema, QUESTION_STAGES } from '../../../shared/src/index';
import type { DisplayView, PlayerView, QuestionStage, ResolvedQuestion } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';
import { ROOM_FIXTURE_FACTORIES } from '../testing/fixtures';
import { createViews } from './index';
import { allQuestions, dependencies, extras, poisonObjects, questionItems } from './test-support';

// Strict at EVERY object boundary: an extra key at any depth must fail, even an
// innocuous-looking field carrying a secret rather than a known private key.
const number = z.number();
const string = z.string();
const bid = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('price'), amountCents: number }).strict(),
  z.object({ kind: z.literal('choice'), choice: z.enum(['higher', 'lower']) }).strict(),
]);
const product = z.object({
  id: string, name: string, brand: string, description: string, packageSize: string, specs: z.array(string),
  category: string, retailer: string, membershipPricing: z.boolean(), imageUrl: string,
}).strict();
const question = z.union([
  z.object({ id: string, type: z.enum(['single', 'tiebreaker']), product }).strict(),
  z.object({ id: string, type: z.literal('higher_lower'), product, proposedPriceCents: number }).strict(),
  z.object({ id: string, type: z.enum(['cart', 'showcase']), title: string, subtitle: string.nullable(), items: z.array(z.object({ product, quantity: number }).strict()) }).strict(),
]);
const timer = z.discriminatedUnion('status', [
  z.object({ status: z.literal('idle'), durationMs: number }).strict(),
  z.object({ status: z.literal('expired'), durationMs: number }).strict(),
  z.object({ status: z.literal('running'), durationMs: number, deadlineAt: number }).strict(),
  z.object({ status: z.literal('paused'), durationMs: number, remainingMs: number }).strict(),
]);
const teaser = z.object({
  id: string, type: string, roundId: string.nullable(), questionNumber: number, questionCount: number,
  attempt: number, eligibleTeamIds: z.array(string),
}).strict();
const presented = teaser.extend({ question, presentationStep: number });
const locked = presented.extend({ lockedTeamIds: z.array(string), timer });
const answers = locked.extend({ answers: z.array(z.object({ teamId: string, value: bid }).strict()), allOver: z.boolean() });
const priceItems = z.array(z.object({ productId: string, unitPriceCents: number, quantity: number, subtotalCents: number }).strict());
const completePrices = z.object({ items: priceItems, totalRevealed: z.literal(true), actualTotalCents: number, higherLowerAnswer: z.enum(['higher', 'lower']).nullable() }).strict();
const prices = z.union([z.object({ items: priceItems, totalRevealed: z.literal(false) }).strict(), completePrices]);
const result = z.object({ teamId: string, points: number, rank: number.nullable(), outcome: string, differenceCents: number.nullable() }).strict();
const active = z.union([
  teaser.extend({ stage: z.literal('preview') }), presented.extend({ stage: z.literal('presenting') }),
  locked.extend({ stage: z.enum(['bidding', 'closed']) }), answers.extend({ stage: z.literal('bids_revealed') }),
  answers.extend({ stage: z.literal('price_reveal'), revealedPrices: prices }),
  answers.extend({ stage: z.literal('results'), revealedPrices: completePrices, results: z.array(result) }),
]);
const highlight = z.object({ teamId: string, questionId: string, productName: string, amountCents: number }).strict();
const stats = z.object({
  questionsPlayed: number, bidsPlaced: number, exactBids: number, overbids: number,
  closestBids: z.array(highlight), biggestOverbids: z.array(highlight),
  higherLower: z.object({ correct: number, submitted: number, possible: number, accuracy: number.nullable() }).strict(),
}).strict();
const base = z.object({
  roomCode: string, version: number, serverNow: number, phase: string, registrationOpen: z.boolean(), settings: gameSettingsSchema,
  teams: z.array(z.object({ id: string, name: string, colour: string, icon: string, memberIds: z.array(string), captainId: string.nullable(), totalPoints: number }).strict()),
  players: z.array(z.object({ id: string, name: string, teamId: string.nullable(), isBot: z.boolean() }).strict()),
  leaderboard: z.array(z.object({ teamId: string, totalPoints: number, rank: number }).strict()),
  round: z.object({ id: string, name: string, number }).strict().nullable(), joinUrl: string,
  final: z.object({ step: string, awards: z.array(z.object({ key: string, title: string, teamIds: z.array(string), value: number, metric: string }).strict()), stats }).strict().nullable(),
  tiebreakResults: z.array(z.object({
    id: string, questionId: string, attempt: number, scoreRevision: number, place: number, teamIds: z.array(string), completedAt: number,
    entries: z.array(z.object({ teamId: string, rank: number, differenceCents: number.nullable() }).strict()),
  }).strict()),
  activeQuestion: active.nullable(),
}).strict();
const displaySchema = base.extend({ role: z.literal('display') });
const playerSchema = base.extend({
  role: z.literal('player'), playerId: string,
  ownTeam: z.object({
    teamId: string, lockedBid: bid.nullable(), canClaimCaptain: z.boolean(),
    suggestions: z.array(z.object({ playerId: string, value: bid, updatedAt: number }).strict()),
  }).strict().nullable(),
});

const forbiddenKeys = new Set([
  'priceCents', 'model', 'sourceUrl', 'priceNote', 'verifiedOn', 'needsRecheck', 'difficulty', 'image', 'imageCredit',
  'tokenHash', 'deviceId', 'rejoin', 'hostToken', 'playerToken', 'rejoinToken', 'sessionId', 'connected', 'hasSession',
  'auditLog', 'commandReceipts', 'fingerprint', 'lineup', 'history', 'scoreLedger', 'currentAttempt', 'earlierAttempts',
  'lockedBids', 'lockedAt', 'leakProbe',
]);

function visit(value: unknown, callback: (value: unknown, path: string) => void, path = ''): void {
  callback(value, path);
  if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) visit(child, callback, path ? `${path}.${key}` : key);
  }
}

function privatePrices(state: RoomState): Set<number> {
  const hidden = new Set<number>();
  const active = state.activeQuestion;
  for (const question of [...allQuestions(state), ...state.history.filter(entry => entry.invalidated).map(entry => entry.question)]) {
    const items = questionItems(question);
    const reveal = question.id === active?.questionId && ['price_reveal', 'results'].includes(active.stage);
    items.forEach((item, index) => {
      if (!reveal || index >= active!.revealProgress.revealedItemCount) {
        hidden.add(item.product.priceCents);
        hidden.add(item.product.priceCents * item.quantity);
      }
    });
    if (!reveal || !active!.revealProgress.totalRevealed) hidden.add(items.reduce((total, item) => total + item.product.priceCents * item.quantity, 0));
  }
  return hidden;
}

// The frozen fixtures are NOT distinctive: 1000 is both an answer and an own-team
// suggestion, 1100 a future answer and a bid, and proposed prices equal later answers.
// Only independently expected, explicitly public paths may excuse these collisions.
// Distinctive-price variants below use no such exceptions, including inside strings.
function permittedCollisions(state: RoomState, view: DisplayView | PlayerView): Map<string, number> {
  const permitted = new Map<string, number>();
  function allow(path: string, value: unknown): void {
    visit(value, (child, suffix) => { if (typeof child === 'number') permitted.set(suffix ? `${path}.${suffix}` : path, child); });
  }
  allow('settings', state.settings);
  const teams = Object.values(state.teams).filter(team => team.deletedAt === null).sort((a, b) => a.createdAt - b.createdAt);
  teams.forEach((team, index) => {
    allow(`teams.${index}.totalPoints`, team.totalPoints);
    allow(`leaderboard.${index}.totalPoints`, team.totalPoints);
  });
  const active = state.activeQuestion;
  const question = allQuestions(state).find(question => question.id === active?.questionId);
  if (active && question) {
    if (active.stage !== 'preview' && question.type === 'higher_lower') allow('activeQuestion.question.proposedPriceCents', question.proposedPriceCents);
    if (['bidding', 'closed', 'bids_revealed', 'price_reveal', 'results'].includes(active.stage)) allow('activeQuestion.timer', active.timer);
    if (['bids_revealed', 'price_reveal', 'results'].includes(active.stage)) {
      Object.values(active.currentAttempt.lockedBids).forEach((bid, index) => allow(`activeQuestion.answers.${index}.value`, bid.value));
    }
    if (['price_reveal', 'results'].includes(active.stage)) {
      questionItems(question).slice(0, active.revealProgress.revealedItemCount).forEach((item, index) => {
        allow(`activeQuestion.revealedPrices.items.${index}.unitPriceCents`, item.product.priceCents);
        allow(`activeQuestion.revealedPrices.items.${index}.subtotalCents`, item.product.priceCents * item.quantity);
      });
      if (active.revealProgress.totalRevealed) allow('activeQuestion.revealedPrices.actualTotalCents', questionItems(question).reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0));
    }
    if (active.stage === 'results') allow('activeQuestion.results', state.history.find(history => history.questionId === active.questionId)!.results);
  }
  if (view.role === 'player') {
    const teamId = state.players[view.playerId]!.teamId;
    if (teamId) {
      allow('ownTeam.lockedBid', active?.currentAttempt.lockedBids[teamId]?.value);
      Object.values(active?.currentAttempt.suggestions[teamId] ?? {}).forEach((suggestion, index) => allow(`ownTeam.suggestions.${index}.value`, suggestion.value));
    }
  }
  return permitted;
}

function assertSecrecy(state: RoomState, view: DisplayView | PlayerView, distinctive: boolean): void {
  const json = JSON.stringify(view);
  const parsed: unknown = JSON.parse(json);
  (view.role === 'display' ? displaySchema : playerSchema).parse(parsed);
  const hidden = privatePrices(state);
  const ownTeamId = view.role === 'player' ? state.players[view.playerId]!.teamId : null;
  const attempt = state.activeQuestion?.currentAttempt;
  if (attempt) {
    if (QUESTION_STAGES.indexOf(state.activeQuestion!.stage) < QUESTION_STAGES.indexOf('bids_revealed')) {
      for (const bid of Object.values(attempt.lockedBids)) if (bid.teamId !== ownTeamId && bid.value.kind === 'price') hidden.add(bid.value.amountCents);
    }
    for (const [teamId, suggestions] of Object.entries(attempt.suggestions)) {
      if (teamId !== ownTeamId) for (const suggestion of Object.values(suggestions)) if (suggestion.value.kind === 'price') hidden.add(suggestion.value.amountCents);
    }
  }
  const permitted = distinctive ? new Map<string, number>() : permittedCollisions(state, view);
  visit(parsed, (value, path) => {
    if (forbiddenKeys.has(path.split('.').at(-1)!)) throw new Error(`Forbidden key at ${path}`);
    if (path.endsWith('suggestions') && (view.role !== 'player' || path !== 'ownTeam.suggestions')) throw new Error(`Foreign suggestions at ${path}`);
    if (typeof value === 'number' && hidden.has(value) && permitted.get(path) !== value) throw new Error(`Unrevealed price ${value} at ${path}`);
  });
  if (distinctive) for (const price of hidden) if (json.includes(String(price))) throw new Error(`Unrevealed price ${price} in serialized payload`);
  for (const player of Object.values(state.players)) {
    expect(json).not.toContain(player.tokenHash);
    expect(json).not.toContain(player.deviceId);
    if (player.rejoin) expect(json).not.toContain(player.rejoin.tokenHash);
  }
  for (const entry of state.auditLog) {
    expect(json).not.toContain(entry.id);
    expect(json).not.toContain(entry.detail);
    if (entry.actor.role === 'host') expect(json).not.toContain(entry.actor.sessionId);
  }
  for (const receipt of state.commandReceipts) {
    expect(json).not.toContain(receipt.commandId);
    expect(json).not.toContain(receipt.fingerprint);
  }
  for (const question of allQuestions(state)) {
    for (const item of questionItems(question)) {
      if (item.product.model) expect(json).not.toContain(item.product.model);
      if (item.product.priceNote) expect(json).not.toContain(item.product.priceNote);
      expect(json).not.toContain(item.product.sourceUrl);
    }
    if (question.id !== state.activeQuestion?.questionId && !state.history.some(history => history.questionId === question.id)) {
      expect(json).not.toContain(question.id);
      for (const item of questionItems(question)) expect(json).not.toContain(item.product.name);
    }
  }
  const current = state.activeQuestion;
  if (!current) { expect(view.activeQuestion).toBeNull(); return; }
  expect(view.activeQuestion?.stage).toBe(current.stage);
  const stageIndex = QUESTION_STAGES.indexOf(current.stage);
  expect(view.activeQuestion).toHaveProperty('id', current.questionId);
  for (const [key, from] of [['question', 1], ['lockedTeamIds', 2], ['answers', 4], ['allOver', 4], ['revealedPrices', 5], ['results', 6]] as const) {
    expect(Object.hasOwn(view.activeQuestion!, key), `${key} at ${current.stage}`).toBe(stageIndex >= from);
  }
  if (view.activeQuestion && 'lockedTeamIds' in view.activeQuestion) expect(view.activeQuestion.lockedTeamIds).toEqual(Object.keys(current.currentAttempt.lockedBids));
  if (view.activeQuestion && 'answers' in view.activeQuestion) {
    expect(view.activeQuestion.answers).toEqual(Object.values(current.currentAttempt.lockedBids).map(bid => ({ teamId: bid.teamId, value: bid.value })));
    expect(view.activeQuestion.allOver).toBe(current.currentAttempt.allOver);
  }
  if (view.role === 'player') {
    const teamId = state.players[view.playerId]!.teamId;
    expect(view.ownTeam?.lockedBid ?? null).toEqual(teamId ? current.currentAttempt.lockedBids[teamId]?.value ?? null : null);
    expect(view.ownTeam?.suggestions ?? []).toEqual(teamId ? Object.values(current.currentAttempt.suggestions[teamId] ?? {}).map(suggestion => ({ playerId: suggestion.playerId, value: suggestion.value, updatedAt: suggestion.updatedAt })) : []);
  }
  if (view.activeQuestion && 'revealedPrices' in view.activeQuestion) {
    const question = allQuestions(state).find(question => question.id === current.questionId)!;
    expect(view.activeQuestion.revealedPrices.items).toEqual(questionItems(question).slice(0, current.revealProgress.revealedItemCount).map(item => ({ productId: item.product.id, unitPriceCents: item.product.priceCents, quantity: item.quantity, subtotalCents: item.product.priceCents * item.quantity })));
    expect(Object.hasOwn(view.activeQuestion.revealedPrices, 'actualTotalCents')).toBe(current.revealProgress.totalRevealed);
    expect(Object.hasOwn(view.activeQuestion.revealedPrices, 'higherLowerAnswer')).toBe(current.revealProgress.totalRevealed);
    if (view.activeQuestion.revealedPrices.totalRevealed) {
      expect(view.activeQuestion.revealedPrices.actualTotalCents).toBe(questionItems(question).reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0));
      expect(view.activeQuestion.revealedPrices.higherLowerAnswer).toBe(question.type === 'higher_lower' ? question.product.priceCents > question.proposedPriceCents ? 'higher' : 'lower' : null);
    }
  }
}

function makePricesDistinctive(state: RoomState): void {
  const ids = new Map<string, number>();
  for (const question of [...allQuestions(state), ...state.history.map(history => history.question)]) {
    for (const { product } of questionItems(question)) {
      if (!ids.has(product.id)) ids.set(product.id, 7_000_003 + ids.size * 1009);
      product.priceCents = ids.get(product.id)!;
      product.priceNote = `PRIVATE_PRICE_NOTE_${product.id}`;
    }
  }
  state.players['player-1']!.rejoin = { tokenHash: 'f'.repeat(64), expiresAt: extras.serverNow + 1000 };
  state.auditLog.push({ id: 'PRIVATE_AUDIT_ID', at: extras.serverNow, actor: { role: 'host', sessionId: 'PRIVATE_HOST_SESSION' }, action: 'settings.update', detail: 'PRIVATE_AUDIT_DETAIL', commandId: 'PRIVATE_COMMAND_ID', target: { kind: 'room' } });
  state.commandReceipts.push({ actorKey: 'host:PRIVATE_HOST_SESSION', commandId: 'PRIVATE_COMMAND_ID', at: extras.serverNow, fingerprint: 'PRIVATE_COMMAND_FINGERPRINT', data: null });
}

function derive(state: RoomState, question: ResolvedQuestion, stage: QuestionStage, count = 0, total = false, presentationStep = 0): RoomState {
  const derived = structuredClone(state);
  derived.phase = 'question'; derived.finalStep = null;
  const roundIndex = question.type === 'tiebreaker' ? 3 : derived.lineup.rounds.findIndex(round => round.type === question.type);
  derived.cursor = { roundIndex, questionIndex: Math.max(0, derived.lineup.rounds[roundIndex]!.questions.findIndex(q => q.id === question.id)) };
  const teamIds = question.type === 'tiebreaker' ? ['team-3', 'team-4'] : Object.keys(derived.teams);
  const beforeBidding = stage === 'preview' || stage === 'presenting';
  derived.activeQuestion = {
    questionId: question.id, stage, attempt: 1, presentationStep,
    revealProgress: { revealedItemCount: count, totalRevealed: total },
    timer: beforeBidding ? { status: 'idle', durationMs: 27000 } : stage === 'bidding' ? { status: 'running', durationMs: 27000, deadlineAt: extras.serverNow + 27000 } : { status: 'expired', durationMs: 27000 },
    currentAttempt: { number: 1, openedAt: beforeBidding ? null : extras.serverNow - 100, closedAt: beforeBidding || stage === 'bidding' ? null : extras.serverNow, lockedBids: {}, suggestions: {}, allOver: false },
    earlierAttempts: [], eligibleTeamIds: teamIds, tiebreakPlace: question.type === 'tiebreaker' ? 3 : null,
  };
  const attempt = derived.activeQuestion.currentAttempt;
  if (!beforeBidding) {
    for (const [index, teamId] of teamIds.entries()) {
      attempt.lockedBids[teamId] = { teamId, playerId: derived.teams[teamId]!.captainId!, lockedAt: extras.serverNow,
        value: question.type === 'higher_lower' ? { kind: 'choice', choice: index % 2 ? 'higher' : 'lower' } : { kind: 'price', amountCents: 1_000_001 + index * 1009 } };
      attempt.suggestions[teamId] = {};
      for (const [memberIndex, playerId] of derived.teams[teamId]!.memberIds.entries()) {
        attempt.suggestions[teamId]![playerId] = { playerId, updatedAt: extras.serverNow,
          value: question.type === 'higher_lower' ? { kind: 'choice', choice: memberIndex % 2 ? 'higher' : 'lower' } : { kind: 'price', amountCents: 2_000_003 + index * 10007 + memberIndex * 1013 } };
      }
    }
  }
  derived.history = derived.history.filter(history => history.questionId !== question.id);
  derived.tiebreakResults = derived.tiebreakResults.filter(result => result.questionId !== question.id);
  if (stage === 'results') derived.history.push({
    questionId: question.id, question: structuredClone(question), roundId: question.type === 'tiebreaker' ? null : derived.lineup.rounds[roundIndex]!.id,
    eligibleTeamIds: teamIds, attempts: [structuredClone(attempt)], finalAttempt: 1, invalidated: false, invalidatedAt: null,
    completedAt: extras.serverNow, resultSetId: question.type === 'tiebreaker' ? null : 'derived-result',
    results: question.type === 'tiebreaker' ? [] : teamIds.map(teamId => ({ teamId, points: 0, rank: null, outcome: 'missing', differenceCents: null })), leaderboardAfter: [],
  });
  return derived;
}

function verifyEveryPublicView(state: RoomState, distinctive: boolean): void {
  const views = createViews(dependencies());
  assertSecrecy(state, views.projectDisplay(state, extras), distinctive);
  for (const player of Object.values(state.players)) if (player.removedAt === null) assertSecrecy(state, views.projectPlayer(state, player.id, extras), distinctive);
}

describe('mechanical serialization secrecy', () => {
  it.each(Object.entries(ROOM_FIXTURE_FACTORIES))('checks the unmodified %s fixture and all 22 phones', (_name, factory) => {
    verifyEveryPublicView(factory(), false);
  });

  it.each(Object.entries(ROOM_FIXTURE_FACTORIES))('checks every question, stage, reveal and showcase step derived from %s', (_name, factory) => {
    const source = factory();
    makePricesDistinctive(source);
    for (const question of allQuestions(source)) {
      const count = questionItems(question).length;
      for (const stage of QUESTION_STAGES) {
        if (stage === 'price_reveal') {
          if ('items' in question) for (let revealed = 0; revealed <= count; revealed++) verifyEveryPublicView(derive(source, question, stage, revealed), true);
          verifyEveryPublicView(derive(source, question, stage, count, true), true);
        } else if (stage === 'presenting' && question.type === 'showcase') {
          for (let step = 0; step <= count; step++) {
            const state = derive(source, question, stage, 0, false, step);
            verifyEveryPublicView(state, true);
            const active = createViews(dependencies()).projectDisplay(state, extras).activeQuestion!;
            if ('question' in active && 'items' in active.question) expect(active.question.items).toHaveLength(Math.min(step + 1, count));
          }
        } else verifyEveryPublicView(derive(source, question, stage, stage === 'results' ? count : 0, stage === 'results'), true);
      }
    }
  }, 60000);

  it('drops injected extra properties from every nested state and dependency object', () => {
    for (const factory of Object.values(ROOM_FIXTURE_FACTORIES)) {
      const state = factory(); poisonObjects(state);
      const deps = dependencies();
      const rank = deps.scoring.rankLeaderboard;
      deps.scoring.rankLeaderboard = input => { const output = rank(input); poisonObjects(output); return output; };
      const awards = deps.awards.computeAwards(state); const stats = deps.awards.computeGameStats(state);
      poisonObjects(awards); poisonObjects(stats);
      deps.awards.computeAwards = () => awards; deps.awards.computeGameStats = () => stats;
      const views = createViews(deps);
      const display = views.projectDisplay(state, extras);
      displaySchema.parse(display);
      for (const player of Object.values(state.players)) playerSchema.parse(views.projectPlayer(state, player.id, extras));
      expect(JSON.stringify(display)).not.toContain('PRIVATE_OBJECT_PROPERTY');
      expect(JSON.stringify(views.projectHost(state, extras))).not.toContain('PRIVATE_OBJECT_PROPERTY');
    }
  });

  it('rejects leaks even when attached under an innocuous key or buried in public strings', () => {
    const source = ROOM_FIXTURE_FACTORIES.bidding(); makePricesDistinctive(source);
    const state = derive(source, allQuestions(source)[0]!, 'bidding');
    const views = createViews(dependencies());
    const leaked = views.projectDisplay(state, extras);
    Object.assign(leaked.teams[0]!, { tooltip: source.lineup.rounds[0].questions[0]!.product.priceCents });
    expect(() => assertSecrecy(state, leaked, true)).toThrow();
    const disguised = views.projectDisplay(state, extras);
    disguised.players[0]!.name = `Secret ${source.lineup.rounds[0].questions[0]!.product.priceCents}`;
    expect(() => assertSecrecy(state, disguised, true)).toThrow('Unrevealed price');
    const early = views.projectDisplay(state, extras);
    Object.assign(early.activeQuestion!, { allOver: true });
    expect(() => assertSecrecy(state, early, true)).toThrow();
    const bidLeak = views.projectPlayer(state, 'player-1', extras);
    bidLeak.players[0]!.name = 'Other team bid: 1001010';
    expect(() => assertSecrecy(state, bidLeak, true)).toThrow('Unrevealed price');
    const suggestionLeak = views.projectDisplay(state, extras);
    suggestionLeak.teams[0]!.name = 'Private suggestion: 2000003';
    expect(() => assertSecrecy(state, suggestionLeak, true)).toThrow('Unrevealed price');
  });

  it('rejects an added field at every reachable object boundary in the public schemas', () => {
    let checked = 0;
    const views = createViews(dependencies());
    for (const factory of Object.values(ROOM_FIXTURE_FACTORIES)) {
      const state = factory();
      for (const view of [views.projectDisplay(state, extras), views.projectPlayer(state, 'player-1', extras)]) {
        const schema = view.role === 'display' ? displaySchema : playerSchema;
        const objects: object[] = [];
        visit(view, value => { if (value && typeof value === 'object' && !Array.isArray(value)) objects.push(value); });
        for (const object of objects) {
          Object.assign(object, { tooltip: 'PRIVATE_LEAK' });
          expect(schema.safeParse(view).success).toBe(false);
          Reflect.deleteProperty(object, 'tooltip');
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});
