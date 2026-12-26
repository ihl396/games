import type { Ack, BidValue } from '../../../shared/src/commands';
import { FINAL_STEPS, QUESTION_STAGES, ROUNDS, type QuestionStage } from '../../../shared/src/constants';
import { defaultGameSettings } from '../../../shared/src/settings';
import type { PlayerView, PublicActiveQuestion, PublicProduct, PublicQuestion } from '../../../shared/src/views';
import { STORAGE_WARNING } from '../core';
import type { PlayerScreenProps } from './screen';

type QuestionType = PublicActiveQuestion['type'];

const now = 1_800_000_000_000;
const mug: PublicProduct = { id: 'catalogue-mug', name: 'Snow Day Stoneware Mug', brand: 'Winter Workshop', description: 'A generous mug for fireside hot chocolate.', packageSize: '16 fl oz · 1 mug', specs: ['Dishwasher safe', 'Glazed stoneware'], category: 'kitchen_appliance', retailer: 'The Christmas Shop', membershipPricing: false, imageUrl: '' };
const blanket: PublicProduct = { id: 'catalogue-blanket', name: 'Cozy Winter Throw', brand: 'Winter Workshop', description: 'A soft throw for your favourite armchair.', packageSize: '50 × 60 in · 1 throw', specs: ['Machine washable', 'Woven cotton'], category: 'household', retailer: 'The Home Shop', membershipPricing: false, imageUrl: '' };
const price: BidValue = { kind: 'price', amountCents: 2400 };
const choice: BidValue = { kind: 'choice', choice: 'lower' };
const teamIds = ['sleighers', 'grinches', 'bells', 'homies'];

export function catalogueView(patch: Partial<PlayerView> = {}): PlayerView {
  return {
    role: 'player', playerId: 'jordan', roomCode: 'ABC234', version: 1, serverNow: now, phase: 'lobby', registrationOpen: true,
    settings: defaultGameSettings(),
    teams: [
      { id: 'sleighers', name: 'The Sleighers', colour: 'red', icon: 'santa', memberIds: ['jordan', 'alex'], captainId: 'jordan', totalPoints: 300 },
      { id: 'grinches', name: 'Resting Grinch Face', colour: 'green', icon: 'tree', memberIds: ['sam', 'lee', 'jo', 'pat'], captainId: 'sam', totalPoints: 240 },
      { id: 'bells', name: 'Jingle Bell Rockers', colour: 'gold', icon: 'bell', memberIds: ['robin'], captainId: 'robin', totalPoints: 180 },
      { id: 'homies', name: 'The Ho Ho Homies', colour: 'blue', icon: 'gift', memberIds: ['riley'], captainId: 'riley', totalPoints: 100 },
    ],
    players: [
      { id: 'jordan', name: 'Jordan', teamId: 'sleighers', isBot: false }, { id: 'alex', name: 'Alex', teamId: 'sleighers', isBot: false },
      ...['sam', 'lee', 'jo', 'pat'].map(id => ({ id, name: id[0]!.toUpperCase() + id.slice(1), teamId: 'grinches', isBot: false })),
      { id: 'robin', name: 'Robin', teamId: 'bells', isBot: false }, { id: 'riley', name: 'Riley', teamId: 'homies', isBot: false },
    ],
    leaderboard: teamIds.map((teamId, index) => ({ teamId, rank: index + 1, totalPoints: [300, 240, 180, 100][index]! })),
    round: null, joinUrl: 'http://party.test/play/ABC234', final: null, tiebreakResults: [], activeQuestion: null,
    ownTeam: { teamId: 'sleighers', lockedBid: null, suggestions: [], canClaimCaptain: false }, ...patch,
  };
}

export function catalogueQuestion(type: QuestionType, stage: QuestionStage): PublicActiveQuestion {
  const round = ROUNDS.find(item => item.type === type);
  const teaser = { id: `catalogue-${type}`, type, roundId: round?.id ?? null, questionNumber: 1, questionCount: round?.count ?? 1, attempt: 1 as const, eligibleTeamIds: type === 'tiebreaker' ? teamIds.slice(0, 2) : teamIds };
  if (stage === 'preview') return { ...teaser, stage };
  const question: PublicQuestion = type === 'cart' || type === 'showcase'
    ? { id: teaser.id, type, title: type === 'cart' ? 'A cozy Christmas cart' : 'The night-in showcase', subtitle: 'Guess the whole package.', items: type === 'cart' ? [{ product: mug, quantity: 3 }] : [{ product: mug, quantity: 1 }, { product: blanket, quantity: 1 }] }
    : type === 'higher_lower' ? { id: teaser.id, type, product: mug, proposedPriceCents: 2999 } : { id: teaser.id, type, product: mug };
  const presented = { ...teaser, question: question.type === 'showcase' && stage === 'presenting' ? { ...question, items: question.items.slice(0, 1) } : question, presentationStep: 0 };
  if (stage === 'presenting') return { ...presented, stage };
  const locked = { ...presented, lockedTeamIds: stage === 'bidding' || stage === 'closed' ? ['grinches'] : ['sleighers', 'grinches'], timer: stage === 'bidding' ? { status: 'running' as const, durationMs: 30000, deadlineAt: now + 22000 } : { status: 'expired' as const, durationMs: 30000 } };
  if (stage === 'bidding' || stage === 'closed') return { ...locked, stage };
  const answers = { ...locked, answers: [{ teamId: 'sleighers', value: type === 'higher_lower' ? choice : price }, { teamId: 'grinches', value: type === 'higher_lower' ? { kind: 'choice' as const, choice: 'higher' as const } : { kind: 'price' as const, amountCents: 2500 } }], allOver: false };
  if (stage === 'bids_revealed') return { ...answers, stage };
  const actualTotalCents = type === 'cart' ? 7497 : type === 'showcase' ? 10498 : 2499;
  const items = type === 'cart' ? [{ productId: mug.id, unitPriceCents: 2499, quantity: 3, subtotalCents: 7497 }] : type === 'showcase' ? [{ productId: mug.id, unitPriceCents: 2499, quantity: 1, subtotalCents: 2499 }, { productId: blanket.id, unitPriceCents: 7999, quantity: 1, subtotalCents: 7999 }] : [];
  const revealedPrices = { totalRevealed: true as const, actualTotalCents, higherLowerAnswer: type === 'higher_lower' ? 'lower' as const : null, items };
  if (stage === 'price_reveal') return { ...answers, stage, revealedPrices };
  return { ...answers, stage, revealedPrices, results: [
    { teamId: 'sleighers', points: type === 'tiebreaker' ? 0 : type === 'higher_lower' ? 50 : type === 'cart' ? 60 : type === 'showcase' ? 180 : 100, rank: type === 'higher_lower' ? null : actualTotalCents > 2500 ? 2 : 1, outcome: type === 'higher_lower' ? 'correct' : 'qualifying', differenceCents: type === 'higher_lower' ? null : actualTotalCents - 2400 },
    { teamId: 'grinches', points: type === 'cart' ? 100 : type === 'showcase' ? 300 : 0, rank: type === 'higher_lower' || actualTotalCents < 2500 ? null : 1, outcome: type === 'higher_lower' ? 'incorrect' : actualTotalCents < 2500 ? 'over' : 'qualifying', differenceCents: type === 'higher_lower' ? null : Math.abs(actualTotalCents - 2500) },
    ...teaser.eligibleTeamIds.slice(2).map(teamId => ({ teamId, points: 0, rank: null, outcome: 'missing' as const, differenceCents: null })),
  ] };
}

const offlineSend = async (): Promise<Ack> => ({ ok: false, error: { code: 'INVALID_STATE', message: 'This is a screen preview. No command was sent.' } });
export function catalogueProps(view: PlayerView | null = catalogueView()): PlayerScreenProps {
  return { roomCode: 'ABC234', view, status: 'live', reason: null, needsCredentials: false, storageWarning: null, pendingCount: 0, countdown: { remainingMs: 22000, seconds: 22, progress: 22 / 30, urgent: false, paused: false }, send: offlineSend, join: async () => { throw new Error('This is a screen preview. No player was registered.'); } };
}

export interface PlayerCatalogueEntry { name: string; props: PlayerScreenProps }
const entry = (name: string, view: PlayerView | null, extra: Partial<PlayerScreenProps> = {}): PlayerCatalogueEntry => ({ name, props: { ...catalogueProps(view), ...extra } });
const questionTypes: QuestionType[] = ['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker'];
const questionStates = questionTypes.flatMap(type => QUESTION_STAGES.flatMap(stage => (['captain', 'teammate'] as const).flatMap(role => {
  const active = catalogueQuestion(type, stage);
  const round = ROUNDS.find(item => item.type === type);
  const make = (locked: boolean) => catalogueView({ phase: 'question', registrationOpen: false, playerId: role === 'captain' ? 'jordan' : 'alex', round: round ? { id: round.id, name: round.name, number: ROUNDS.indexOf(round) + 1 } : null, activeQuestion: 'lockedTeamIds' in active ? { ...active, lockedTeamIds: locked ? ['sleighers', 'grinches'] : ['grinches'] } : active, ownTeam: { teamId: 'sleighers', lockedBid: locked ? type === 'higher_lower' ? choice : price : null, suggestions: stage === 'preview' || stage === 'presenting' ? [] : [{ playerId: 'alex', value: type === 'higher_lower' ? choice : { kind: 'price', amountCents: 2300 }, updatedAt: now }], canClaimCaptain: false } });
  if (stage === 'bidding' || stage === 'closed') return [entry(`${type} / ${stage} / ${role} / before lock`, make(false)), entry(`${type} / ${stage} / ${role} / locked`, make(true))];
  return [entry(`${type} / ${stage} / ${role}`, make(!['preview', 'presenting'].includes(stage)))];
})));
const bidding = catalogueView({ phase: 'question', registrationOpen: false, activeQuestion: catalogueQuestion('single', 'bidding') });
const pausedQuestion = catalogueQuestion('single', 'bidding');
const results = catalogueQuestion('single', 'results');
const noTeam = catalogueView({ ownTeam: null, players: catalogueView().players.map(player => player.id === 'jordan' ? { ...player, teamId: null } : player), teams: catalogueView().teams.map(team => team.id === 'sleighers' ? { ...team, captainId: 'alex', memberIds: ['alex'] } : team) });
const questionsPlayed = ROUNDS.reduce((total, round) => total + round.count, 0);
const stats = { questionsPlayed, bidsPlaced: questionsPlayed * teamIds.length, exactBids: 3, overbids: 12, closestBids: [], biggestOverbids: [], higherLower: { correct: 18, submitted: 24, possible: 24, accuracy: .75 } };
const finalView = catalogueView({ phase: 'final', registrationOpen: false, final: { step: 'intro', awards: [
  { key: 'pricing_psychic', title: 'Pricing Psychic', teamIds: ['sleighers'], value: 2, metric: 'count' },
  { key: 'christmas_bargain_hunter', title: 'Christmas Bargain Hunter', teamIds: ['grinches'], value: 10, metric: 'count' },
  { key: 'comeback_claus', title: 'The Comeback Claus', teamIds: ['bells'], value: 1, metric: 'rank_gain' },
  { key: 'naughty_list', title: 'Naughty List', teamIds: ['homies'], value: 5, metric: 'count' },
], stats } });
const finalTeams = [
  { name: 'winner', teamId: 'sleighers', playerId: 'jordan' },
  { name: 'runner-up', teamId: 'grinches', playerId: 'sam' },
  { name: 'third-place', teamId: 'bells', playerId: 'robin' },
  { name: 'shared place', teamId: 'homies', playerId: 'riley' },
  { name: 'no prize', teamId: 'homies', playerId: 'riley' },
];
const finalStates = ([...FINAL_STEPS, 'ended'] as const).flatMap(step => finalTeams.map(({ name, teamId, playerId }) => entry(
  step === 'ended' ? `Ended / ${name}` : `Final / ${step} / ${name}`,
  {
    ...finalView, phase: step === 'ended' ? 'ended' : 'final', playerId,
    ownTeam: { teamId, lockedBid: null, suggestions: [], canClaimCaptain: false },
    teams: finalView.teams.map(team => name === 'shared place' && team.id === teamId ? { ...team, totalPoints: 180 } : team),
    leaderboard: finalView.leaderboard.map(standing => name === 'shared place' && standing.teamId === teamId ? { ...standing, rank: 3, totalPoints: 180 } : standing),
    final: { step: step === 'ended' ? 'standings' : step, awards: finalView.final!.awards, stats },
  },
)));

export const playerStateCatalogue: PlayerCatalogueEntry[] = [
  entry('No session / display name', null, { needsCredentials: true, status: 'refused' }),
  entry('Returning session / connecting', null, { status: 'connecting' }),
  entry('Rejoin link / restoring', null, { restoring: true, status: 'connecting' }),
  entry('Expired rejoin / name form', null, { needsCredentials: true, status: 'refused', recoveryError: 'This link has expired. Enter your name, or ask the host for a fresh link.' }),
  entry('Removed or refused session / name form', null, { needsCredentials: true, status: 'refused', reason: { code: 'UNAUTHORIZED', message: 'Invalid player credential.' } }),
  entry('Unknown room', null, { status: 'refused', reason: { code: 'ROOM_NOT_FOUND', message: 'Room not found.' } }),
  entry('Storage unavailable', null, { needsCredentials: true, status: 'refused', storageWarning: STORAGE_WARNING }),
  entry('Choose a team / some full', noTeam),
  entry('Choose a team / team limit', { ...noTeam, settings: { ...noTeam.settings, maxTeams: 4 } }),
  entry('No team / registration closed', { ...noTeam, registrationOpen: false }),
  entry('Mid-game / choose first team', { ...noTeam, phase: 'question', activeQuestion: catalogueQuestion('single', 'bidding') }),
  entry('Lobby / captain', catalogueView()),
  entry('Lobby / teammate', catalogueView({ playerId: 'alex' })),
  entry('Lobby / registration closed', catalogueView({ registrationOpen: false })),
  ...ROUNDS.map((round, index) => entry(`Round intro / ${round.type}`, catalogueView({ phase: 'round_intro', registrationOpen: false, round: { id: round.id, name: round.name, number: index + 1 } }))),
  ...questionStates,
  entry('Paused', { ...bidding, activeQuestion: 'timer' in pausedQuestion ? { ...pausedQuestion, timer: { status: 'paused', remainingMs: 22000, durationMs: 30000 } } : pausedQuestion }, { countdown: { ...catalogueProps().countdown, paused: true } }),
  entry('Time expired / awaiting snapshot', bidding, { countdown: { remainingMs: 0, seconds: 0, progress: 0, paused: false, urgent: true } }),
  entry('Rebid / everyone over', { ...bidding, activeQuestion: { ...catalogueQuestion('single', 'bidding'), attempt: 2 }, ownTeam: { teamId: 'sleighers', lockedBid: null, suggestions: [], canClaimCaptain: false } }),
  entry('All bids over / before reveal', { ...bidding, activeQuestion: { ...catalogueQuestion('single', 'bids_revealed'), ...('answers' in catalogueQuestion('single', 'bids_revealed') ? { allOver: true } : {}) } }),
  ...(['cart', 'showcase'] as const).map(type => {
    const active = catalogueQuestion(type, 'price_reveal');
    return entry(`${type} / partial price reveal`, { ...bidding, activeQuestion: active.stage === 'price_reveal' ? { ...active, revealedPrices: { totalRevealed: false, items: active.revealedPrices.items.slice(0, 1) } } : active });
  }),
  ...(['over', 'exact', 'qualifying'] as const).map(outcome => {
    const value: BidValue = { kind: 'price', amountCents: outcome === 'over' ? 2599 : outcome === 'exact' ? 2499 : 2399 };
    return entry(`Results / ${outcome === 'qualifying' ? 'close' : outcome}`, { ...bidding, ownTeam: { teamId: 'sleighers', lockedBid: value, suggestions: [], canClaimCaptain: false }, activeQuestion: results.stage === 'results' ? { ...results, answers: results.answers.map(answer => answer.teamId === 'sleighers' ? { ...answer, value } : answer), results: results.results.map(result => result.teamId === 'sleighers' ? { ...result, outcome, rank: outcome === 'over' ? null : 1, points: outcome === 'over' ? 0 : outcome === 'exact' ? 200 : 100, differenceCents: outcome === 'exact' ? 0 : 100 } : result) } : results });
  }),
  entry('Leaderboard / own team highlighted', catalogueView({ phase: 'leaderboard', registrationOpen: false })),
  entry('Tiebreaker / spectator', catalogueView({ playerId: 'robin', phase: 'question', registrationOpen: false, activeQuestion: catalogueQuestion('tiebreaker', 'bidding'), ownTeam: { teamId: 'bells', lockedBid: null, suggestions: [], canClaimCaptain: false } })),
  entry('Captain offline', { ...bidding, playerId: 'alex', ownTeam: { teamId: 'sleighers', lockedBid: null, suggestions: [], canClaimCaptain: true } }),
  entry('Reconnecting / retained screen', bidding, { status: 'reconnecting' }),
  entry('Reconnecting / pending command', bidding, { status: 'reconnecting', pendingCount: 1 }),
  ...finalStates,
];
