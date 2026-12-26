import {
  DEFAULT_TEAM_NAMES, QUESTION_STAGES, ROUNDS, TEAM_COLOUR_KEYS, TEAM_ICON_KEYS, defaultGameSettings,
  type Award, type DisplayView, type GameStats, type PublicActiveQuestion, type PublicProduct, type PublicQuestion, type QuestionStage, type QuestionType,
} from '../../../shared/src';
import type { DisplayScreenProps } from './screen';

// Public-only, synthetic snapshots. No bank or server fixture enters the client graph.
const product: PublicProduct = {
  id: 'espresso-machine', name: 'Breville Barista Express Espresso Machine — Brushed Stainless Steel', brand: 'Breville',
  description: 'An espresso machine with a built-in grinder and a manual steam wand.',
  packageSize: '1 espresso machine with integrated grinder', specs: ['Integrated conical burr grinder with 16 settings', '54 mm stainless-steel portafilter', 'Manual steam wand for milk texturing'],
  category: 'kitchen_appliance', retailer: 'Breville US', membershipPricing: false, imageUrl: '/media/breville-barista-express-steel.jpg',
};
const products: PublicProduct[] = [product,
  { ...product, id: 'wreaths', imageUrl: '/media/wondershop-mini-red-bow-wreaths-14-in-2-pack.jpg', name: 'Wondershop Mini Christmas Wreaths with Red Bows — 14 inches, 2 Pack', brand: 'Wondershop', category: 'christmas_decor', retailer: 'Target', packageSize: '2 wreaths; 14 inches diameter each', specs: ['Faux cedar leaves with red bows'] },
  { ...product, id: 'detergent', imageUrl: '/media/tide-original-he-158-fl-oz-126-loads.jpg', name: 'Tide Original HE Liquid Laundry Detergent — 158 fl oz, 126 loads', brand: 'Tide', category: 'household', retailer: 'Target', packageSize: '158 fl oz; 126 loads', specs: ['Concentrated liquid detergent'] },
  { ...product, id: 'paper-towels', imageUrl: '/media/kirkland-paper-towels-12-rolls-160-sheets.jpg', name: 'Kirkland Signature Paper Towels — 12 Individually Wrapped Rolls', brand: 'Kirkland Signature', category: 'household', retailer: 'Costco Same-Day', membershipPricing: true, packageSize: '12 rolls; 160 sheets per roll', specs: ['Two-ply Create-a-Size paper towels'] },
  { ...product, id: 'dishwasher-pacs', imageUrl: '/media/kirkland-ultrashine-fresh-pacs-105-count.jpg', name: 'Kirkland Signature UltraShine Fresh Dishwasher Pacs — 105 count', brand: 'Kirkland Signature', category: 'household', retailer: 'Costco Same-Day', membershipPricing: true, packageSize: '105 dishwasher detergent pacs', specs: ['Fresh-scent dishwasher detergent pacs'] },
  { ...product, id: 'hair-dryer', imageUrl: '/media/dyson-nural-plum-copper.jpg', name: 'Dyson Supersonic Nural Hair Dryer — Limited Edition Plum/Copper', brand: 'Dyson', category: 'personal_care', retailer: 'Target', packageSize: '1 dryer, 5 styling attachments and presentation case', specs: ['Sensor-equipped hair dryer'] },
  { ...product, id: 'squeezer', imageUrl: '/media/alessi-juicy-salif-polished.jpg', name: 'Alessi Juicy Salif Citrus Squeezer — Mirror-Polished Aluminium', brand: 'Alessi', category: 'kitchen_appliance', retailer: 'Alessi US', packageSize: '1 squeezer; 11.42 inches high', specs: ['Cast-aluminium citrus squeezer'] },
];
const names = ['Alex', 'Jordan', 'Morgan', 'Sam', 'Taylor', 'Casey', 'Riley', 'Cameron'];
function base(teamCount = 6): DisplayView {
  const teams = Array.from({ length: teamCount }, (_, i) => ({
    id: `team-${i}`, name: DEFAULT_TEAM_NAMES[i]!, colour: TEAM_COLOUR_KEYS[i]!, icon: TEAM_ICON_KEYS[i]!,
    memberIds: Array.from({ length: i < 4 ? 4 : 3 }, (_, j) => `player-${i}-${j}`), captainId: `player-${i}-0`, totalPoints: 840 - i * 60,
  }));
  return {
    role: 'display', roomCode: 'XMAS24', version: 1, serverNow: 1_800_000_000_000, phase: 'lobby', registrationOpen: true,
    settings: { ...defaultGameSettings(), maxTeams: teamCount > 6 ? 10 : 6 }, teams,
    players: teams.flatMap((team, i) => team.memberIds.map((id, j) => ({ id, name: `${names[j]} ${i + 1}`, teamId: team.id, isBot: false }))),
    leaderboard: teams.map((team, i) => ({ teamId: team.id, totalPoints: team.totalPoints, rank: i + 1 })),
    round: null, joinUrl: 'http://192.168.1.42:3000/play/XMAS24', final: null, tiebreakResults: [], activeQuestion: null,
  };
}
const questionsPlayed = ROUNDS.reduce((total, round) => total + round.count, 0);
const stats: GameStats = {
  questionsPlayed, bidsPlaced: questionsPlayed * 6, exactBids: 4, overbids: 19,
  closestBids: [{ teamId: 'team-0', questionId: 'q-single', productName: product.name, amountCents: 0 }],
  biggestOverbids: [{ teamId: 'team-3', questionId: 'q-single', productName: product.name, amountCents: 2345 }],
  higherLower: { correct: 28, submitted: 36, possible: 36, accuracy: 28 / 36 },
};
const awards: Award[] = [
  { key: 'biggest_spender', title: 'Biggest Spender', teamIds: ['team-3'], value: 2345, metric: 'cents' },
  { key: 'christmas_bargain_hunter', title: 'Christmas Bargain Hunter', teamIds: ['team-1', 'team-2'], value: 7, metric: 'count' },
  { key: 'pricing_psychic', title: 'Pricing Psychic', teamIds: ['team-0'], value: 3, metric: 'count' },
  { key: 'naughty_list', title: 'Naughty List', teamIds: ['team-4'], value: 6, metric: 'count' },
  { key: 'comeback_claus', title: 'The Comeback Claus', teamIds: ['team-5'], value: 4, metric: 'rank_gain' },
];
export const catalogueCountdown = { remainingMs: 22000, seconds: 22, progress: 22 / 30, urgent: false, paused: false };
function question(type: QuestionType): PublicQuestion {
  const id = `q-${type}`;
  if (type === 'cart' || type === 'showcase') return { id, type, title: type === 'cart' ? 'The Big Christmas Shopping Cart' : 'The Ultimate Christmas Home Upgrade', subtitle: 'Full retail packages. Every quantity counts.', items: products.slice(0, type === 'cart' ? 7 : 4).map((product, i) => ({ product, quantity: i === 1 ? 2 : 1 })) };
  if (type === 'higher_lower') return { id, type, product, proposedPriceCents: 20000 };
  return { id, type, product };
}
function questionView(type: QuestionType, stage: QuestionStage, teamCount = 6, tiedPlace: 1 | 2 | 3 = 2): DisplayView {
  const view = base(teamCount);
  const q = question(type);
  const roundIndex = type === 'cart' ? 1 : type === 'higher_lower' ? 2 : type === 'showcase' ? 3 : 0;
  const round = ROUNDS[roundIndex]!;
  view.phase = 'question'; view.registrationOpen = false;
  view.round = { id: round.id, name: round.name, number: roundIndex + 1 };
  const tiedTeamIds = [`team-${tiedPlace - 1}`, `team-${tiedPlace}`];
  if (type === 'tiebreaker') {
    const totalPoints = view.leaderboard[tiedPlace - 1]!.totalPoints;
    view.teams = view.teams.map(team => tiedTeamIds.includes(team.id) ? { ...team, totalPoints } : team);
    view.leaderboard = view.leaderboard.map(entry => tiedTeamIds.includes(entry.teamId) ? { ...entry, rank: tiedPlace, totalPoints } : entry);
  }
  const teaser = { id: q.id, type, roundId: type === 'tiebreaker' ? null : round.id, questionNumber: 1, questionCount: round.count, attempt: 1 as const, eligibleTeamIds: type === 'tiebreaker' ? tiedTeamIds : view.teams.map(team => team.id) };
  const presented = { ...teaser, question: q, presentationStep: 'items' in q ? q.items.length : 0 };
  const locked = { ...presented, lockedTeamIds: type === 'tiebreaker' ? teaser.eligibleTeamIds : teaser.eligibleTeamIds.slice(0, -1), timer: stage === 'bidding' ? { status: 'running' as const, durationMs: 30000, deadlineAt: view.serverNow + 22000 } : { status: 'expired' as const, durationMs: 30000 } };
  const answers = { ...locked, allOver: false, answers: locked.lockedTeamIds.map((teamId, i) => ({ teamId, value: type === 'higher_lower' ? { kind: 'choice' as const, choice: i % 2 ? 'lower' as const : 'higher' as const } : { kind: 'price' as const, amountCents: [24000, 23000, 25000, 21000, 24000, 19000, 18000, 20000, 30000][i]! } })) };
  const revealedPrices = { items: ('items' in q ? q.items : [{ product, quantity: 1 }]).map(({ product, quantity }, i) => {
    const unitPriceCents = 'items' in q ? (type === 'showcase' && i === 0 ? 13000 : [1000, 2000, 3000, 4000, 5000, 6000, 1000][i]!) : 24000;
    return { productId: product.id, quantity, unitPriceCents, subtotalCents: unitPriceCents * quantity };
  }), totalRevealed: true as const, actualTotalCents: 24000, higherLowerAnswer: type === 'higher_lower' ? 'higher' as const : null };
  let active: PublicActiveQuestion;
  switch (stage) {
    case 'preview': active = { ...teaser, stage }; break;
    case 'presenting': active = { ...presented, stage }; break;
    case 'bidding': case 'closed': active = { ...locked, stage }; break;
    case 'bids_revealed': active = { ...answers, stage }; break;
    case 'price_reveal': active = { ...answers, stage, revealedPrices }; break;
    case 'results': active = { ...answers, stage, revealedPrices, results: type === 'tiebreaker' ? [] : teaser.eligibleTeamIds.map((teamId, i) => ({ teamId, points: i === teaser.eligibleTeamIds.length - 1 ? 0 : type === 'higher_lower' ? i % 2 ? 0 : 50 : (type === 'showcase' ? [600, 90, 0, 0, 600, 0, 0, 0, 0, 0] : [200, 30, 0, 0, 200, 0, 0, 0, 0, 0])[i]!, rank: type === 'higher_lower' || i === teaser.eligibleTeamIds.length - 1 ? null : [1, 3, null, 4, 1, 6, 7, 5, null, null][i]!, outcome: i === teaser.eligibleTeamIds.length - 1 ? 'missing' : type === 'higher_lower' ? i % 2 ? 'incorrect' : 'correct' : i === 0 || i === 4 ? 'exact' : i === 2 || i === 8 ? 'over' : 'qualifying', differenceCents: type === 'higher_lower' || i === teaser.eligibleTeamIds.length - 1 ? null : [0, 1000, 1000, 3000, 0, 5000, 6000, 4000, 6000][i]! })) }; break;
  }
  view.activeQuestion = active;
  if (type === 'tiebreaker' && stage === 'results') {
    view.tiebreakResults = [{ id: 'tb-1', questionId: q.id, attempt: 1, scoreRevision: 1, place: tiedPlace, teamIds: teaser.eligibleTeamIds, entries: tiedTeamIds.map((teamId, i) => ({ teamId, rank: i + 1, differenceCents: i * 1000 })), completedAt: view.serverNow }];
    view.leaderboard = view.leaderboard.map(entry => entry.teamId === tiedTeamIds[1] ? { ...entry, rank: tiedPlace + 1 } : entry);
  }
  return view;
}
function state(name: string, view: DisplayView | null, props: Partial<DisplayScreenProps> = {}) { return { name, props: { view, status: 'live', countdown: catalogueCountdown, soundReady: true, ...props } satisfies DisplayScreenProps }; }
const questionTypes = ['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker'] as const;
const stageStates = questionTypes.flatMap(type => QUESTION_STAGES.map(stage => state(`${type} / ${stage}`, questionView(type, stage))));
const tenTeams = base(10);
tenTeams.teams = tenTeams.teams.map((team, i) => ({ ...team, name: `The Christmas Champions${i}`, captainId: `long-${i}-0`, memberIds: Array.from({ length: 3 }, (_, j) => `long-${i}-${j}`) }));
tenTeams.players = tenTeams.teams.flatMap((team, i) => team.memberIds.map((id, j) => ({ id, name: `Alexandria Winter ${String(i * 3 + j + 1).padStart(2, '0')}`, teamId: team.id, isBot: false })));
const middleCart = questionView('cart', 'price_reveal', 10);
if (middleCart.activeQuestion?.stage === 'price_reveal') middleCart.activeQuestion.revealedPrices = { items: middleCart.activeQuestion.revealedPrices.items.slice(0, 3), totalRevealed: false };
const allOver = questionView('single', 'bids_revealed');
if (allOver.activeQuestion?.stage === 'bids_revealed') { allOver.activeQuestion.allOver = true; allOver.activeQuestion.answers = allOver.activeQuestion.answers.map(answer => ({ ...answer, value: { kind: 'price', amountCents: 99900 } })); }
const attemptTwo = questionView('single', 'bidding');
if (attemptTwo.activeQuestion) attemptTwo.activeQuestion.attempt = 2;
const secondAllOver = structuredClone(allOver);
if (secondAllOver.activeQuestion) secondAllOver.activeQuestion.attempt = 2;
const paused = questionView('single', 'bidding');
if (paused.activeQuestion?.stage === 'bidding') paused.activeQuestion.timer = { status: 'paused', durationMs: 30000, remainingMs: 4000 };
const sharedThird = base(10);
sharedThird.phase = 'final'; sharedThird.final = { step: 'third', awards, stats };
sharedThird.leaderboard = sharedThird.leaderboard.map(entry => entry.rank === 4 ? { ...entry, rank: 3, totalPoints: 720 } : entry);
const leaderboard = { ...base(10), phase: 'leaderboard' as const };
const finalStates = (['intro', 'third', 'second', 'first', 'awards', 'standings'] as const).map(step => state(`final / ${step}`, { ...base(10), phase: 'final', final: { step, awards, stats } }));
const sharedCrowd = structuredClone(sharedThird);
sharedCrowd.teams = tenTeams.teams;
sharedCrowd.players = tenTeams.players;
sharedCrowd.leaderboard = sharedCrowd.leaderboard.map(entry => entry.rank >= 3 ? { ...entry, rank: 3, totalPoints: 720 } : entry);
const maximumBids = questionView('single', 'bids_revealed', 10);
maximumBids.teams = tenTeams.teams;
maximumBids.players = tenTeams.players;
if (maximumBids.activeQuestion?.stage === 'bids_revealed') maximumBids.activeQuestion.answers = maximumBids.activeQuestion.answers.map(answer => ({ ...answer, value: { kind: 'price', amountCents: 100_000_000 } }));
const longCart = questionView('cart', 'bidding', 10);
longCart.teams = tenTeams.teams;
longCart.players = tenTeams.players;
const showcaseSteps = Array.from({ length: 5 }, (_, step) => {
  const view = questionView('showcase', 'presenting');
  if (view.activeQuestion?.stage === 'presenting' && view.activeQuestion.question.type === 'showcase') {
    view.activeQuestion.presentationStep = step;
    view.activeQuestion.question.items = view.activeQuestion.question.items.slice(0, step + 1);
  }
  return state(`showcase / item step ${step}`, view);
});
const revealSteps = (['cart', 'showcase'] as const).flatMap(type => Array.from({ length: type === 'cart' ? 8 : 5 }, (_, step) => {
  const view = questionView(type, 'price_reveal');
  if (view.activeQuestion?.stage === 'price_reveal') view.activeQuestion.revealedPrices = { items: view.activeQuestion.revealedPrices.items.slice(0, step), totalRevealed: false };
  return state(`${type} / revealed items ${step}`, view);
}));
const sevenItemShowcases = (['presenting', 'bidding'] as const).map(stage => {
  const view = questionView('showcase', stage, 10);
  if (view.activeQuestion?.stage === stage && view.activeQuestion.question.type === 'showcase') {
    view.activeQuestion.question.items = products.map(product => ({ product, quantity: 1 }));
    view.activeQuestion.presentationStep = products.length;
  }
  return state(`showcase / seven items / ${stage}`, view);
});
const lastShowcaseItem = structuredClone(sevenItemShowcases[0]!.props.view!);
if (lastShowcaseItem.activeQuestion?.stage === 'presenting') lastShowcaseItem.activeQuestion.presentationStep = products.length - 1;

export const displayStateCatalogue: { name: string; props: DisplayScreenProps }[] = [
  state('lobby / empty', base(0)), state('lobby / six teams', base()), state('lobby / ten teams, long names', tenTeams),
  ...ROUNDS.map((round, i) => state(`round intro / ${round.id}`, { ...base(), phase: 'round_intro', round: { id: round.id, name: round.name, number: i + 1 } })),
  ...stageStates, ...showcaseSteps, ...revealSteps, ...sevenItemShowcases,
  state('showcase / seven items / last item', lastShowcaseItem),
  ...([1, 2, 3] as const).flatMap(place => QUESTION_STAGES.map(stage => state(`tiebreaker / tied place ${place} / ${stage}`, questionView('tiebreaker', stage, 6, place)))),
  state('cart / seven items mid-reveal, ten teams', middleCart),
  ...QUESTION_STAGES.map(stage => state(`cart / ten teams / ${stage}`, questionView('cart', stage, 10))),
  state('all over / first attempt', allOver), state('all over / second attempt', secondAllOver), state('second attempt / bidding', attemptTwo),
  state('countdown / final five', questionView('single', 'bidding'), { countdown: { remainingMs: 4000, seconds: 4, progress: 4 / 30, urgent: true, paused: false } }),
  state('countdown / paused', paused, { countdown: { remainingMs: 4000, seconds: 4, progress: 4 / 30, urgent: true, paused: true } }),
  state('countdown / zero awaiting server', questionView('single', 'bidding'), { countdown: { remainingMs: 0, seconds: 0, progress: 0, urgent: true, paused: false } }),
  state('leaderboard / first visit', leaderboard), state('leaderboard / movement', leaderboard, { previousLeaderboard: leaderboard.leaderboard.map(entry => ({ ...entry, rank: 11 - entry.rank, totalPoints: entry.totalPoints - 100 })) }),
  ...finalStates, ...awards.map((_, awardIndex) => state(`final / award card ${awardIndex + 1}`, { ...base(), phase: 'final', final: { step: 'awards', awards, stats } }, { awardIndex })),
  state('final / shared third place', sharedThird), state('final / no awards', { ...base(), phase: 'final', final: { step: 'awards', awards: [], stats } }),
  ...[0, 1, 2].map(podiumPage => state(`final / eight shared winners / page ${podiumPage + 1}`, sharedCrowd, { podiumPage })),
  state('final / biggest overbid highlight', { ...base(10), phase: 'final', final: { step: 'standings', awards, stats } }, { statIndex: 1 }),
  state('bids / maximum amount and long names', maximumBids), state('cart / long team names bidding', longCart),
  state('ended / full standings', { ...base(10), phase: 'ended', final: { step: 'standings', awards, stats } }),
  state('connection / reconnecting with last screen', questionView('cart', 'bidding'), { status: 'reconnecting' }),
  state('connection / initial', null, { status: 'connecting', roomCode: 'XMAS24' }),
  state('connection / unknown room', null, { status: 'refused', roomCode: 'BAD234', reason: { code: 'ROOM_NOT_FOUND', message: 'This room could not be found.' } }),
  state('sound / needs a tap', base(), { soundReady: false, onEnableSound: async () => true }),
  state('reduced motion / exact reveal', questionView('single', 'price_reveal'), { reducedMotion: true }),
  state('reduced motion / welcome', base(), { reducedMotion: true }),
];
