import {
  bidValueSchema, FINAL_STEPS, gameSettingsSchema, isRoomCode, nameKey, PHASES, productSchema,
  QUESTION_STAGES, ROUNDS, sanitiseName, TEAM_COLOUR_KEYS, TEAM_ICON_KEYS,
} from '../../../shared/src/index';
import type { ResolvedQuestion } from '../../../shared/src/index';
import type { AttemptState, RoomState } from './room-state';

function requireInvariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`RoomState invariant: ${message}`);
}
function unique(values: readonly string[], message: string): void { requireInvariant(new Set(values).size === values.length, message); }
function integer(value: number, label: string, min = 0): void { requireInvariant(Number.isSafeInteger(value) && value >= min, `${label} must be a safe integer >= ${min}`); }
function jsonOnly(value: unknown, path = 'state', ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') { requireInvariant(Number.isFinite(value), `${path} is not a finite JSON number`); return; }
  requireInvariant(typeof value === 'object', `${path} is not JSON-serialisable`);
  requireInvariant(!ancestors.has(value), `${path} is cyclic`);
  requireInvariant(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null, `${path} must contain plain data, not classes/Maps/Sets/Dates`);
  ancestors.add(value);
  for (const [key, child] of Object.entries(value)) {
    requireInvariant(!['playerToken', 'hostToken', 'rejoinToken', 'connected', 'socketId'].includes(key), `${path}.${key} is runtime-only or a raw credential`);
    jsonOnly(child, `${path}.${key}`, ancestors);
  }
  ancestors.delete(value);
}
function productsOf(question: ResolvedQuestion) { return 'items' in question ? question.items.map(item => item.product) : [question.product]; }
function checkQuestion(question: ResolvedQuestion): void {
  requireInvariant(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(question.id), `invalid resolved question id ${question.id}`);
  requireInvariant(['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker'].includes(question.type), `unknown question type for ${question.id}`);
  for (const product of productsOf(question)) requireInvariant(productSchema.safeParse(product).success, `invalid embedded product ${product.id} in ${question.id}`);
  if ('items' in question) {
    requireInvariant(question.items.length > 0, `${question.id} has no items`);
    unique(question.items.map(item => item.product.id), `${question.id} repeats a product; use quantity`);
    for (const item of question.items) integer(item.quantity, `${question.id} quantity`, 1);
    integer(question.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0), `${question.id} total`, 1);
  }
  if (question.type === 'higher_lower') {
    integer(question.proposedPriceCents, `${question.id} proposed price`, 1);
    requireInvariant(question.proposedPriceCents !== question.product.priceCents, `${question.id} proposed price equals actual price`);
  }
}
export function savedCartSlots(state: RoomState): 3 | 5 {
  return state.cartSlots ?? (state.lineup.rounds[1].questions.length <= 3 ? 3 : ROUNDS[1].count);
}
/** Pure diagnostic checker. It validates structure/accounting, never computes awards or transitions. */
export function assertRoomStateInvariants(state: RoomState): void {
  jsonOnly(state);
  requireInvariant(state.schemaVersion === 1, 'unsupported schemaVersion');
  requireInvariant(isRoomCode(state.roomCode), 'roomCode must use the canonical six-character alphabet');
  integer(state.version, 'version');
  integer(state.createdAt, 'createdAt'); integer(state.updatedAt, 'updatedAt'); integer(state.lastSavedAt, 'lastSavedAt');
  requireInvariant(state.createdAt <= state.lastSavedAt && state.lastSavedAt === state.updatedAt, 'timestamps must satisfy createdAt <= lastSavedAt === updatedAt');
  requireInvariant(gameSettingsSchema.safeParse(state.settings).success, 'settings do not satisfy GameSettings');
  requireInvariant(PHASES.includes(state.phase), 'unknown phase');
  const teams = Object.values(state.teams);
  const players = Object.values(state.players);
  const liveTeams = teams.filter(team => team.deletedAt === null);
  const livePlayers = players.filter(player => player.removedAt === null);
  requireInvariant(liveTeams.length <= state.settings.maxTeams, 'team count exceeds maxTeams');
  unique(liveTeams.map(team => nameKey(team.name)), 'team names must be unique case-insensitively');
  unique(livePlayers.map(player => nameKey(player.name)), 'player names must be unique case-insensitively');
  unique(players.map(player => player.deviceId), 'device ids must be unique (registration is idempotent per device)');
  unique(players.map(player => player.tokenHash), 'player token hashes must be unique');
  unique(players.flatMap(player => player.rejoin ? [player.rejoin.tokenHash] : []), 'one-time rejoin token hashes must be unique');
  unique(liveTeams.map(team => team.colour), 'team colours must be distinct');
  unique(liveTeams.map(team => team.icon), 'team icons must be distinct');
  const memberships = new Set<string>();
  for (const [id, team] of Object.entries(state.teams)) {
    requireInvariant(id === team.id, `team map key ${id} does not match id`);
    requireInvariant(team.name.length > 0 && sanitiseName(team.name, 'team') === team.name, `team ${id} name is not canonical`);
    requireInvariant(TEAM_COLOUR_KEYS.includes(team.colour) && TEAM_ICON_KEYS.includes(team.icon), `team ${id} has unknown colour/icon`);
    integer(team.createdAt, `team ${id} createdAt`);
    requireInvariant(team.memberIds.length <= state.settings.teamCapacity, `team ${id} exceeds capacity`);
    unique(team.memberIds, `team ${id} repeats a member`);
    requireInvariant(team.memberIds.length ? team.captainId !== null && team.memberIds.includes(team.captainId) : team.captainId === null, `team ${id} must have exactly one member captain when non-empty, and no captain when empty`);
    if (team.deletedAt !== null) { integer(team.deletedAt, `team ${id} deletedAt`); requireInvariant(team.memberIds.length === 0, `deleted team ${id} has members`); }
    let previousJoined = -1;
    for (const playerId of team.memberIds) {
      const player = state.players[playerId];
      requireInvariant(player && player.removedAt === null && player.teamId === id, `team ${id} membership for ${playerId} is inconsistent`);
      requireInvariant(!memberships.has(playerId), `player ${playerId} belongs to multiple teams`);
      memberships.add(playerId);
      requireInvariant(player.teamJoinedAt !== null && player.teamJoinedAt >= previousJoined, `team ${id} members must be in longest-standing membership order`);
      previousJoined = player.teamJoinedAt;
    }
    integer(team.totalPoints, `team ${id} totalPoints`, Number.MIN_SAFE_INTEGER);
    const total = state.scoreLedger.filter(event => event.teamId === id && !event.void).reduce((sum, event) => sum + event.points, 0);
    requireInvariant(team.totalPoints === total, `team ${id} totalPoints ${team.totalPoints} does not match ledger total ${total}`);
  }
  for (const [id, player] of Object.entries(state.players)) {
    requireInvariant(id === player.id, `player map key ${id} does not match id`);
    requireInvariant(player.name.length > 0 && sanitiseName(player.name, 'player') === player.name, `player ${id} name is not canonical`);
    requireInvariant(player.deviceId.length > 0, `player ${id} has no deviceId`);
    requireInvariant(/^[a-f0-9]{64}$/.test(player.tokenHash), `player ${id} tokenHash must be a SHA-256 hex hash, never a raw token`);
    integer(player.joinedAt, `player ${id} joinedAt`);
    if (player.teamJoinedAt !== null) integer(player.teamJoinedAt, `player ${id} teamJoinedAt`);
    if (player.removedAt !== null) { integer(player.removedAt, `player ${id} removedAt`); requireInvariant(player.teamId === null, `removed player ${id} still has a team`); }
    requireInvariant(player.teamId === null ? !memberships.has(id) && player.teamJoinedAt === null : memberships.has(id), `player ${id} team reference is inconsistent`);
    if (player.rejoin) {
      requireInvariant(/^[a-f0-9]{64}$/.test(player.rejoin.tokenHash), `player ${id} rejoin token must be hashed`);
      integer(player.rejoin.expiresAt, `player ${id} rejoin expiry`);
    }
  }
  requireInvariant(state.lineup.rounds.length === 4, 'frozen lineup must have four rounds');
  const lineupQuestions: ResolvedQuestion[] = [];
  state.lineup.rounds.forEach((round, index) => {
    requireInvariant(round.id === ROUNDS[index]?.id && round.type === ROUNDS[index]?.type, `round ${index} identity/type is invalid`);
    if (state.phase === 'lobby') {
      const count = round.type === 'cart' ? savedCartSlots(state) : ROUNDS[index]!.count;
      requireInvariant(round.questions.length === count, `lobby round ${round.id} has wrong question count`);
    }
    for (const question of round.questions) requireInvariant(question.type === round.type, `question ${question.id} does not match round ${round.id}`);
    lineupQuestions.push(...round.questions);
  });
  requireInvariant(state.lineup.backups.every(question => question.type !== ('tiebreaker' as string)), 'backup cannot be a tiebreaker');
  requireInvariant(state.lineup.tiebreakers.every(question => question.type === 'tiebreaker'), 'tiebreaker pool contains an official question');
  if (state.phase === 'lobby') requireInvariant(state.lineup.tiebreakers.length >= 5, 'lobby needs at least five tiebreakers');
  lineupQuestions.push(...state.lineup.backups, ...state.lineup.tiebreakers);
  unique(lineupQuestions.map(question => question.id), 'frozen lineup has duplicate question ids');
  unique(lineupQuestions.flatMap(question => productsOf(question).map(product => product.id)), 'frozen lineup reuses a product across questions');
  lineupQuestions.forEach(checkQuestion);
  const findQuestion = (id: string) => lineupQuestions.find(question => question.id === id) ?? state.history.find(history => history.questionId === id)?.question;
  const checkAttempt = (attempt: AttemptState, question: ResolvedQuestion, eligible?: readonly string[]) => {
    requireInvariant(attempt.number === 1 || attempt.number === 2, `${question.id} has invalid attempt number`);
    if (attempt.number === 2) requireInvariant(question.type !== 'higher_lower' && question.type !== 'tiebreaker', `${question.type} cannot rebid`);
    if (attempt.openedAt !== null) integer(attempt.openedAt, 'attempt openedAt');
    if (attempt.closedAt !== null) { integer(attempt.closedAt, 'attempt closedAt'); requireInvariant(attempt.openedAt !== null && attempt.closedAt >= attempt.openedAt, 'attempt closes before opening'); }
    const checkValue = (value: unknown) => {
      requireInvariant(bidValueSchema.safeParse(value).success, `${question.id} has an invalid bid/suggestion`);
      const kind = (value as { kind: string }).kind;
      requireInvariant(kind === (question.type === 'higher_lower' ? 'choice' : 'price'), `${question.id} bid kind does not match question type`);
    };
    for (const [teamId, bid] of Object.entries(attempt.lockedBids)) {
      requireInvariant(teamId === bid.teamId && state.teams[teamId], `${question.id} bid refers to a missing team ${teamId}`);
      requireInvariant(state.players[bid.playerId], `${question.id} bid refers to missing player ${bid.playerId}`);
      if (eligible) requireInvariant(eligible.includes(teamId), `${question.id} bid from ineligible team ${teamId}`);
      requireInvariant(attempt.openedAt !== null, `${question.id} has a bid before bidding opened`);
      integer(bid.lockedAt, 'bid lockedAt');
      requireInvariant(bid.lockedAt >= attempt.openedAt, 'bid predates bidding opening');
      checkValue(bid.value);
    }
    for (const [teamId, suggestions] of Object.entries(attempt.suggestions)) {
      requireInvariant(state.teams[teamId], `${question.id} suggestions refer to missing team ${teamId}`);
      if (eligible) requireInvariant(eligible.includes(teamId), `${question.id} suggestions from ineligible team ${teamId}`);
      for (const [playerId, suggestion] of Object.entries(suggestions)) {
        requireInvariant(playerId === suggestion.playerId && state.players[playerId], `${question.id} suggestion refers to missing player ${playerId}`);
        checkValue(suggestion.value); integer(suggestion.updatedAt, 'suggestion updatedAt');
      }
    }
    if (attempt.closedAt !== null || attempt.allOver) {
      if (question.type === 'higher_lower' || question.type === 'tiebreaker') {
        requireInvariant(!attempt.allOver, `${question.type} cannot be allOver`);
        return;
      }
      const total = 'items' in question ? question.items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0) : question.product.priceCents;
      const bids = Object.values(attempt.lockedBids);
      const allOver = bids.length > 0 && bids.every(bid => bid.value.kind === 'price' && bid.value.amountCents > total);
      requireInvariant(attempt.allOver === allOver, `${question.id} allOver flag contradicts its bids`);
    }
  };
  if (state.phase === 'lobby') requireInvariant(state.cursor === null && state.activeQuestion === null && state.finalStep === null && state.history.length === 0 && state.scoreLedger.length === 0 && state.tiebreakResults.length === 0, 'lobby cannot have game progress');
  if (state.cursor) {
    integer(state.cursor.roundIndex, 'cursor roundIndex'); integer(state.cursor.questionIndex, 'cursor questionIndex');
    const round = state.lineup.rounds[state.cursor.roundIndex];
    requireInvariant(round && state.cursor.questionIndex <= round.questions.length, 'cursor outside frozen lineup');
    const earlier = state.lineup.rounds.flatMap<ResolvedQuestion>((candidate, index) => index < state.cursor!.roundIndex ? candidate.questions : index === state.cursor!.roundIndex ? candidate.questions.slice(0, state.cursor!.questionIndex) : []);
    for (const question of earlier) requireInvariant(state.history.some(history => history.questionId === question.id), `cursor skipped question ${question.id} without history`);
  } else requireInvariant(state.phase === 'lobby' || state.phase === 'ended', 'non-lobby game needs a cursor');
  if (state.phase === 'question') requireInvariant(state.activeQuestion, 'question phase requires an active question');
  if (state.phase === 'round_intro') requireInvariant(state.activeQuestion === null, 'round intro cannot have an active question');
  if (state.phase === 'final') requireInvariant(state.finalStep !== null, 'final phase needs a final step');
  if (state.phase !== 'final' && state.phase !== 'ended') requireInvariant(state.finalStep === null, 'final step before final phase');
  if (state.finalStep !== null) requireInvariant(FINAL_STEPS.includes(state.finalStep), 'unknown final step');
  const active = state.activeQuestion;
  if (active) {
    const question = findQuestion(active.questionId);
    requireInvariant(question, `active question ${active.questionId} is not frozen`);
    requireInvariant(QUESTION_STAGES.includes(active.stage), 'unknown question stage');
    requireInvariant(active.attempt === active.currentAttempt.number, 'active attempt number disagrees with currentAttempt');
    requireInvariant(active.earlierAttempts.length === active.attempt - 1, 'active question has missing/extra earlier attempts');
    active.earlierAttempts.forEach((attempt, index) => { requireInvariant(attempt.number === index + 1 && attempt.closedAt !== null, 'earlier attempts must be closed and sequential'); checkAttempt(attempt, question, active.eligibleTeamIds); });
    unique(active.eligibleTeamIds, 'eligible team ids must be unique');
    requireInvariant(active.eligibleTeamIds.every(id => state.teams[id]), 'eligible team does not exist');
    if (question.type === 'tiebreaker') {
      requireInvariant(active.tiebreakPlace !== null && [1, 2, 3].includes(active.tiebreakPlace) && active.eligibleTeamIds.length >= 2, 'tiebreak needs a prize place and at least two teams');
      const totals = active.eligibleTeamIds.map(id => state.teams[id]?.totalPoints);
      requireInvariant(totals.every(total => total === totals[0]), 'tiebreak eligible teams must have equal totals');
      const ahead = liveTeams.filter(team => team.totalPoints > (totals[0] ?? 0)).length;
      const tiedBlockSize = liveTeams.filter(team => team.totalPoints === totals[0]).length;
      requireInvariant(ahead < active.tiebreakPlace && active.tiebreakPlace <= ahead + tiedBlockSize, 'tiebreak group does not occupy requested prize place');
    } else {
      requireInvariant(active.tiebreakPlace === null, 'regular question has tiebreak place');
      requireInvariant(state.cursor && state.lineup.rounds[state.cursor.roundIndex]?.questions[state.cursor.questionIndex]?.id === active.questionId, 'active question does not match cursor');
    }
    checkAttempt(active.currentAttempt, question, active.eligibleTeamIds);
    integer(active.presentationStep, 'presentationStep');
    const itemCount = 'items' in question ? question.items.length : 1;
    requireInvariant(question.type === 'showcase' ? active.presentationStep <= itemCount : active.presentationStep === 0, 'presentation step outside bounds');
    integer(active.revealProgress.revealedItemCount, 'revealedItemCount');
    requireInvariant(active.revealProgress.revealedItemCount <= itemCount, 'reveal progress exceeds item count');
    requireInvariant(!active.revealProgress.totalRevealed || active.revealProgress.revealedItemCount === itemCount, 'total revealed before all items');
    const canReveal = active.stage === 'price_reveal' || active.stage === 'results';
    requireInvariant(canReveal || (!active.revealProgress.totalRevealed && active.revealProgress.revealedItemCount === 0), 'price revealed before price_reveal stage');
    if (canReveal && !('items' in question)) requireInvariant(active.revealProgress.totalRevealed, 'single-item price reveal must reveal its total immediately');
    if (active.stage === 'results') requireInvariant(active.revealProgress.totalRevealed, 'results before total revealed');
    integer(active.timer.durationMs, 'timer durationMs');
    if (active.timer.status === 'running') { integer(active.timer.deadlineAt, 'timer deadlineAt'); requireInvariant(active.stage === 'bidding', 'running timer outside bidding'); }
    else if (active.timer.status === 'paused') { integer(active.timer.remainingMs, 'timer remainingMs'); requireInvariant(active.stage === 'bidding', 'paused timer outside bidding'); }
    else requireInvariant(active.timer.status === 'idle' || active.timer.status === 'expired', 'unknown timer status');
    if (active.stage === 'bidding') {
      requireInvariant(active.timer.status === 'running' || active.timer.status === 'paused', 'bidding requires running or paused timer');
      requireInvariant(active.currentAttempt.openedAt !== null && active.currentAttempt.closedAt === null, 'bidding needs an open attempt');
    }
    if (active.stage === 'preview' || active.stage === 'presenting') requireInvariant(active.currentAttempt.openedAt === null && Object.keys(active.currentAttempt.lockedBids).length === 0 && Object.keys(active.currentAttempt.suggestions).length === 0 && active.timer.status === 'idle', 'preview/presenting cannot contain bids, suggestions or a started timer');
    if (['closed', 'bids_revealed', 'price_reveal', 'results'].includes(active.stage)) requireInvariant(active.currentAttempt.closedAt !== null, 'closed or later stage must have a closed attempt');
    if (active.stage === 'results') requireInvariant(state.history.some(history => history.questionId === question.id && !history.invalidated), 'results stage requires scored history');
  }
  unique(state.history.map(history => history.questionId), 'duplicate question history');
  unique(state.scoreLedger.map(event => event.id), 'duplicate score event id');
  for (const event of state.scoreLedger) {
    requireInvariant(state.teams[event.teamId], `score event ${event.id} refers to a missing team`);
    integer(event.points, `score event ${event.id} points`, Number.MIN_SAFE_INTEGER); integer(event.createdAt, `score event ${event.id} createdAt`);
    requireInvariant(event.void ? !!event.voidReason?.trim() : event.voidReason === null, `score event ${event.id} void flag/reason disagree`);
    if (event.source.kind === 'adjustment') {
      const source = event.source;
      requireInvariant(source.reason.trim().length > 0, `manual adjustment ${event.id} needs a reason`);
      requireInvariant(state.auditLog.some(entry => entry.action === 'score.adjust' && entry.commandId === source.commandId && entry.target.kind === 'team' && entry.target.teamId === event.teamId), `manual adjustment ${event.id} needs an audit entry`);
    }
    else {
      const source = event.source;
      requireInvariant(event.points >= 0, `question score ${event.id} cannot be negative`);
      requireInvariant(state.history.some(history => history.questionId === source.questionId), `score event ${event.id} has no history`);
    }
  }
  for (const history of state.history) {
    checkQuestion(history.question);
    requireInvariant(history.questionId === history.question.id, 'history id disagrees with embedded question');
    unique(history.eligibleTeamIds, 'duplicate eligible team in history');
    requireInvariant(history.eligibleTeamIds.every(id => state.teams[id]), 'history eligible team does not exist');
    requireInvariant(history.question.type === 'tiebreaker' ? history.roundId === null : ROUNDS.some(round => round.id === history.roundId && round.type === history.question.type), 'history round does not match question type');
    requireInvariant(history.attempts.length === history.finalAttempt, `${history.questionId} history attempts are incomplete`);
    history.attempts.forEach((attempt, index) => { requireInvariant(attempt.number === index + 1, 'history attempts must be sequential'); checkAttempt(attempt, history.question, history.eligibleTeamIds); });
    integer(history.completedAt, 'history completedAt');
    requireInvariant(history.invalidated === (history.invalidatedAt !== null), 'history invalidation flag/time disagree');
    const events = state.scoreLedger.filter(event => event.source.kind === 'question' && event.source.questionId === history.questionId);
    const live = events.filter(event => !event.void);
    if (history.invalidated) {
      requireInvariant(live.length === 0, `invalidated question ${history.questionId} has non-void scores`);
      requireInvariant(state.auditLog.some(entry => entry.action === 'question.invalidate' && entry.target.kind === 'question' && entry.target.questionId === history.questionId), `invalidated question ${history.questionId} needs an audit entry`);
    }
    else if (history.question.type !== 'tiebreaker') {
      requireInvariant(history.resultSetId !== null && live.length > 0, `scored question ${history.questionId} must have exactly one non-void result set`);
      requireInvariant(live.every(event => event.source.kind === 'question' && event.source.resultSetId === history.resultSetId && event.source.attempt === history.finalAttempt), `scored question ${history.questionId} has multiple result sets or scored an earlier attempt`);
      unique(live.map(event => event.teamId), `scored question ${history.questionId} has duplicate team awards`);
      requireInvariant(live.length === history.results.length && live.length === history.eligibleTeamIds.length && live.every(event => history.eligibleTeamIds.includes(event.teamId)), `question ${history.questionId} result/ledger/eligible counts disagree`);
      for (const result of history.results) requireInvariant(live.some(event => event.teamId === result.teamId && event.points === result.points), `question ${history.questionId} result for ${result.teamId} differs from ledger`);
      requireInvariant(history.attempts.every(attempt => attempt.closedAt !== null), 'scored history contains an open attempt');
    } else requireInvariant(history.resultSetId === null && events.length === 0 && history.results.length === 0, 'tiebreakers cannot award points');
    unique(history.results.map(result => result.teamId), 'duplicate team in question results');
    for (const result of history.results) {
      requireInvariant(state.teams[result.teamId], 'question result refers to missing team'); integer(result.points, 'question result points');
      if (result.rank !== null) integer(result.rank, 'question result rank', 1);
      if (result.differenceCents !== null) integer(result.differenceCents, 'question result difference');
    }
    unique(history.leaderboardAfter.map(entry => entry.teamId), 'duplicate leaderboard history entry');
    for (const entry of history.leaderboardAfter) { requireInvariant(state.teams[entry.teamId], 'leaderboard history refers to missing team'); integer(entry.rank, 'leaderboard history rank', 1); }
  }
  integer(state.scoreRevision, 'scoreRevision');
  const resultSets = new Set(state.scoreLedger.flatMap(event => event.source.kind === 'question' ? [event.source.resultSetId] : []));
  const expectedRevision = resultSets.size + state.scoreLedger.filter(event => event.source.kind === 'adjustment').length + state.history.filter(history => history.invalidated).length;
  requireInvariant(state.scoreRevision === expectedRevision, 'scoreRevision does not match result sets, adjustments and invalidations');
  unique(state.tiebreakResults.map(result => result.id), 'duplicate tiebreak result id');
  for (const result of state.tiebreakResults) {
    requireInvariant(result.scoreRevision === state.scoreRevision, 'score change must clear stale tiebreak results');
    requireInvariant([1, 2, 3].includes(result.place) && result.attempt === 1, 'invalid tiebreak place/attempt');
    requireInvariant(state.history.some(history => history.questionId === result.questionId && history.question.type === 'tiebreaker' && !history.invalidated), 'tiebreak result needs completed non-invalidated history');
    unique(result.teamIds, 'duplicate eligible team in tiebreak result'); unique(result.entries.map(entry => entry.teamId), 'duplicate tiebreak entry');
    requireInvariant(result.teamIds.length >= 2 && result.entries.length === result.teamIds.length, 'tiebreak result team/entry count mismatch');
    for (const entry of result.entries) { requireInvariant(result.teamIds.includes(entry.teamId) && state.teams[entry.teamId], 'invalid tiebreak entry team'); integer(entry.rank, 'tiebreak rank', 1); if (entry.differenceCents !== null) integer(entry.differenceCents, 'tiebreak difference'); }
    const total = state.teams[result.teamIds[0] ?? '']?.totalPoints;
    requireInvariant(result.teamIds.every(id => state.teams[id]?.totalPoints === total), 'stale tiebreak result after score change');
    requireInvariant(!state.scoreLedger.some(event => event.createdAt > result.completedAt && !event.void), 'score change must clear tiebreak results');
  }
  if (state.finalStep !== null) for (const question of state.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions)) requireInvariant(state.history.some(history => history.questionId === question.id), 'final started before official questions completed');
  unique(state.auditLog.map(entry => entry.id), 'duplicate audit id');
  for (const entry of state.auditLog) { integer(entry.at, 'audit timestamp'); requireInvariant(entry.action.length > 0 && entry.detail.trim().length > 0, 'audit entry needs action and detail'); }
  unique(state.commandReceipts.map(receipt => `${receipt.actorKey}/${receipt.commandId}`), 'duplicate command receipt for actor');
}
