import { DEFAULT_TEAM_NAMES, FINAL_STEPS, QUESTION_STAGES, ROUNDS, TEAM_COLOUR_KEYS, TEAM_ICON_KEYS, type QuestionStage } from '../../../shared/src/constants';
import type { Product, ResolvedLineup, ResolvedQuestion } from '../../../shared/src';
import type { HostView } from '../../../shared/src/views';
import { defaultGameSettings } from '../../../shared/src/settings';
import type { HostCommandInput } from '../core';
import { loginErrorMessage, type HostApi, type HostScreenProps } from './model';

// Synthetic screen fixtures. This module is deliberately not imported by the route.
const questionsPlayed = ROUNDS.reduce((total, round) => total + round.count, 0);
const now = 1807200000000;
function product(id: string, name: string, priceCents = 2499): Product {
  return { id, name, priceCents, brand: 'Winter Workshop', model: 'Party sample', description: 'A festive sample product for a warm winter gathering.', packageSize: '1 unit', specs: ['Reusable', 'Gift ready'], retailer: 'The Christmas Shop', sourceUrl: 'https://example.invalid/product', verifiedOn: '2026-12-05', membershipPricing: false, priceNote: null, needsRecheck: false, image: null, imageCredit: null, category: 'christmas_decor', difficulty: 2 };
}
const singles = Array.from({ length: ROUNDS[0].count }, (_, i) => ({ id: `single-${i}`, type: 'single' as const, product: product(`ornament-${i}`, `Keepsake ornament ${i + 1}`) }));
const carts = Array.from({ length: ROUNDS[1].count }, (_, i) => ({ id: `cart-${i}`, type: 'cart' as const, title: `Christmas breakfast ${i + 1}`, subtitle: 'A basket for the whole family', items: [{ product: product(`mug-${i}`, 'Christmas mugs', 1299), quantity: 2 }, { product: product(`cocoa-${i}`, 'Hot cocoa tin', 899), quantity: 1 }] }));
const choices = Array.from({ length: ROUNDS[2].count }, (_, i) => ({ id: `choice-${i}`, type: 'higher_lower' as const, product: product(`lights-${i}`, `Twinkling lights ${i + 1}`, 3999), proposedPriceCents: 2999 }));
const showcases = [{ id: 'showcase', type: 'showcase' as const, title: 'The ultimate cozy Christmas', subtitle: 'Everything for a magical evening', items: [{ product: product('blanket', 'Christmas blanket', 5999), quantity: 1 }, { product: product('speaker', 'Party speaker', 12999), quantity: 1 }, { product: product('tree', 'Christmas tree', 24999), quantity: 1 }] }];
const lineup: ResolvedLineup = {
  bankGeneratedOn: '2026-12-05',
  rounds: [{ id: 'round1', type: 'single', questions: singles }, { id: 'round2', type: 'cart', questions: carts }, { id: 'round3', type: 'higher_lower', questions: choices }, { id: 'round4', type: 'showcase', questions: showcases }],
  backups: [{ id: 'spare-single', type: 'single', product: { ...product('spare-ornament', 'Snow globe'), needsRecheck: true } }, { ...carts[0]!, id: 'spare-cart', items: carts[0]!.items.map(item => ({ ...item, product: { ...item.product, id: `spare-${item.product.id}` } })) }, { ...choices[0]!, id: 'spare-choice', product: { ...choices[0]!.product, id: 'spare-lights-0' } }, { ...showcases[0]!, id: 'spare-showcase', items: showcases[0]!.items.map(item => ({ ...item, product: { ...item.product, id: `spare-${item.product.id}` } })) }],
  tiebreakers: Array.from({ length: 5 }, (_, i) => ({ id: `tie-${i}`, type: 'tiebreaker', product: product(`mystery-${i}`, `Mystery present ${i + 1}`, 7799) })),
};
const common: HostCommandInput['type'][] = ['settings.update', 'registration.set', 'team.create', 'team.rename', 'team.delete', 'player.move', 'player.remove', 'player.rename', 'captain.set', 'player.issueRejoin', 'display.reload', 'game.reset', 'game.end'];
const editor: HostCommandInput['type'][] = ['lineup.reload', 'lineup.reorder', 'lineup.move', 'lineup.swap', 'lineup.editProduct', 'lineup.editQuestion'];
export function hostFixture(): HostView {
  const teams = DEFAULT_TEAM_NAMES.slice(0, 6).map((name, i) => ({ id: `team-${i}`, name, colour: TEAM_COLOUR_KEYS[i]!, icon: TEAM_ICON_KEYS[i]!, memberIds: Array.from({ length: i < 4 ? 4 : 3 }, (_, n) => `player-${i}-${n}`), captainId: `player-${i}-0`, totalPoints: (6 - i) * 100 }));
  return { role: 'host', roomCode: 'ABC234', version: 1, serverNow: now, phase: 'lobby', registrationOpen: true, settings: defaultGameSettings(), teams, players: teams.flatMap((team, i) => team.memberIds.map((id, n) => ({ id, name: `${['Alex', 'Jordan', 'Sam', 'Riley', 'Charlie', 'Morgan'][i]} ${n + 1}`, teamId: team.id, isBot: i === 5, connected: true, joinedAt: now + n, hasSession: true, rejoinExpiresAt: null }))), leaderboard: teams.map((team, i) => ({ teamId: team.id, rank: i + 1, totalPoints: team.totalPoints })), round: null, joinUrl: 'http://192.168.1.40:3000/play/ABC234', final: null, tiebreakResults: [], activeQuestion: null, lineup: structuredClone(lineup), history: [], legalCommands: [...common, ...editor, 'game.start'], auditLog: [{ id: 'audit-1', at: now, actor: 'Host', action: 'player.move', detail: 'Alex 1 moved to The Sleighers.' }, { id: 'audit-2', at: now + 1000, actor: 'Host', action: 'score.adjust', detail: 'The Sleighers: +50 points. Reason: corrected scoring entry.' }] };
}
export function editedLineupFixture(): HostView {
  const view = hostFixture(); const { lineup } = view;
  lineup.rounds[0].questions[0]!.product.name = 'Hand-painted keepsake ornament';
  lineup.rounds[0].questions[0]!.product.priceCents = 3199;
  lineup.rounds[0].questions.reverse();
  const spare = lineup.backups.find(question => question.type === 'single')!;
  const displaced = lineup.rounds[0].questions[0]!;
  lineup.rounds[0].questions[0] = spare; lineup.backups[lineup.backups.indexOf(spare)] = displaced;
  displaced.product.priceCents = 2799;
  const cart = lineup.rounds[1].questions[0]!; cart.title = 'Edited holiday hamper'; cart.subtitle = 'Packed for this party'; cart.items[0]!.quantity = 3; cart.items.reverse();
  cart.items[0]!.product.priceCents = 1099;
  lineup.rounds[1].questions.reverse();
  lineup.rounds[2].questions[0]!.proposedPriceCents = 4999;
  lineup.rounds[2].questions.reverse();
  lineup.rounds[3].questions[0]!.title = 'Our Christmas showcase'; lineup.rounds[3].questions[0]!.subtitle = null;
  lineup.rounds[3].questions[0]!.items.reverse();
  lineup.backups.reverse(); lineup.tiebreakers.reverse();
  lineup.tiebreakers[0]!.product.priceCents = 8299; lineup.tiebreakers[0]!.product.priceNote = 'Price checked for this room';
  return view;
}
export function questionFixture(type: ResolvedQuestion['type'], stage: QuestionStage): HostView {
  const view = hostFixture();
  const question = [...view.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions), ...view.lineup.tiebreakers].find(question => question.type === type)!;
  const round = ROUNDS.find(round => round.type === type);
  const items = 'items' in question ? question.items : [{ product: question.product, quantity: 1 }];
  const actual = items.reduce((sum, item) => sum + item.product.priceCents * item.quantity, 0);
  const stages: Record<QuestionStage, HostCommandInput['type'][]> = { preview: ['question.present'], presenting: type === 'showcase' ? ['question.presentNext'] : ['bidding.open'], bidding: ['timer.pause', 'timer.extend', 'bidding.close', 'bid.unlock'], closed: ['bidding.reopen', 'bids.reveal'], bids_revealed: ['price.reveal'], price_reveal: type === 'cart' || type === 'showcase' ? ['price.revealNext'] : ['results.show'], results: ['leaderboard.show', 'game.next', 'tiebreaker.start'] };
  view.phase = 'question'; view.registrationOpen = false; view.round = round ? { id: round.id, name: round.name, number: ROUNDS.indexOf(round) + 1 } : null;
  view.activeQuestion = { id: question.id, type, roundId: round?.id ?? null, questionNumber: 1, questionCount: round?.count ?? 1, attempt: 1, eligibleTeamIds: view.teams.map(team => team.id), stage, question, presentationStep: 0, revealProgress: { revealedItemCount: stage === 'results' ? items.length : 0, totalRevealed: stage === 'results' || (stage === 'price_reveal' && items.length === 1) }, timer: stage === 'bidding' ? { status: 'running', durationMs: 30000, deadlineAt: now + 22000 } : { status: 'idle', durationMs: 30000 }, lockedBids: ['preview', 'presenting'].includes(stage) ? [] : view.teams.slice(0, 3).map((team, i) => ({ teamId: team.id, value: type === 'higher_lower' ? { kind: 'choice', choice: i === 0 ? 'lower' : 'higher' } : { kind: 'price', amountCents: actual - 100 * i } })), allOver: ['closed', 'bids_revealed', 'price_reveal', 'results'].includes(stage) ? false : null, actualTotalCents: actual, higherLowerAnswer: type === 'higher_lower' ? 'higher' : null, results: stage === 'results' ? view.teams.map((team, i) => ({ teamId: team.id, points: i === 0 ? 200 : i === 1 ? 60 : 0, rank: i + 1, outcome: i === 0 ? 'exact' : 'qualifying', differenceCents: i * 100 })) : null };
  view.legalCommands = [...common, 'score.adjust', 'question.invalidate', ...stages[stage]]; return view;
}
const unavailable = async (): Promise<never> => { throw new Error('This is an offline screen catalogue.'); };
const api: HostApi = { getBank: unavailable, replaceBank: unavailable, resetBank: unavailable, uploadImage: unavailable, exportJson: unavailable, exportCsv: unavailable, addBots: unavailable, removeBots: unavailable };
export function hostProps(view: HostView | null = hostFixture()): HostScreenProps {
  const timer = view?.activeQuestion?.timer;
  const remainingMs = timer?.status === 'running' ? Math.max(0, timer.deadlineAt - view!.serverNow) : timer?.status === 'paused' ? Math.max(0, timer.remainingMs) : 0;
  const seconds = Math.ceil(remainingMs / 1000);
  return { signedIn: true, view, status: 'live', countdown: { remainingMs, seconds, progress: timer && timer.durationMs > 0 ? Math.min(1, remainingMs / timer.durationMs) : 0, urgent: seconds > 0 && seconds <= 5, paused: timer?.status === 'paused' }, send: async () => ({ ok: true }), api, rooms: [], network: { lanBaseUrls: ['http://192.168.1.40:3000', 'http://10.0.0.40:3000'], publicBaseUrl: 'http://192.168.1.40:3000' }, selectedRoom: view?.roomCode ?? null, onLogin: unavailable, onSelectRoom: () => {}, onCreateRoom: unavailable, onRefreshRooms: unavailable };
}
export interface HostCatalogueEntry { name: string; props: HostScreenProps }
const empty = hostFixture(); empty.players = []; empty.teams = []; empty.leaderboard = []; empty.auditLog = [];
const filling = hostFixture(); filling.teams = filling.teams.slice(0, 2); filling.players = filling.players.filter(player => filling.teams.some(team => team.id === player.teamId)); filling.leaderboard = filling.leaderboard.slice(0, 2);
const intro = hostFixture(); intro.phase = 'round_intro'; intro.registrationOpen = false; intro.round = { id: 'round1', name: ROUNDS[0].name, number: 1 }; intro.legalCommands = [...common, 'score.adjust', 'round.begin'];
const paused = questionFixture('single', 'bidding'); paused.activeQuestion!.timer = { status: 'paused', durationMs: 30000, remainingMs: 22000 }; paused.legalCommands = paused.legalCommands.filter(type => type !== 'timer.pause').concat('timer.resume');
const over = questionFixture('single', 'closed'); over.activeQuestion!.allOver = true; over.activeQuestion!.lockedBids = over.teams.map(team => ({ teamId: team.id, value: { kind: 'price', amountCents: 9999 } })); over.legalCommands.push('rebid.start');
const offline = questionFixture('single', 'bidding'); offline.players[0]!.connected = false;
const leaderboard = questionFixture('single', 'results'); leaderboard.phase = 'leaderboard'; leaderboard.legalCommands = leaderboard.legalCommands.filter(type => type !== 'leaderboard.show');
function prizeTieFixture(place: 1 | 2 | 3, usedTiebreakers = 0): HostView {
  const view = questionFixture('showcase', 'results');
  view.leaderboard[place]!.rank = place; view.leaderboard[place]!.totalPoints = view.leaderboard[place - 1]!.totalPoints; view.teams[place]!.totalPoints = view.teams[place - 1]!.totalPoints;
  view.legalCommands = view.legalCommands.filter(type => type !== 'game.next').concat('final.start');
  view.activeQuestion!.presentationStep = view.lineup.rounds[3].questions[0]!.items.length;
  view.history = view.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions).map(question => ({ question: structuredClone(question), invalidated: false, attempts: [{ attempt: 1, bids: question.id === view.activeQuestion!.id ? view.activeQuestion!.lockedBids : [], allOver: false }], results: question.id === view.activeQuestion!.id ? view.activeQuestion!.results : view.teams.map(team => ({ teamId: team.id, points: 0, rank: null, outcome: 'missing', differenceCents: null })) }));
  const teamIds = view.leaderboard.filter(entry => entry.rank === place).map(entry => entry.teamId);
  for (const question of view.lineup.tiebreakers.slice(0, usedTiebreakers)) {
    const bids = teamIds.map(teamId => ({ teamId, value: { kind: 'price' as const, amountCents: question.product.priceCents - 100 } }));
    view.history.push({ question: structuredClone(question), invalidated: false, attempts: [{ attempt: 1, bids, allOver: false }], results: [] });
    view.tiebreakResults.push({ id: `result-${question.id}`, questionId: question.id, attempt: 1, scoreRevision: 0, place, teamIds, entries: teamIds.map(teamId => ({ teamId, rank: 1, differenceCents: 100 })), completedAt: now });
    view.activeQuestion = { ...questionFixture('tiebreaker', 'results').activeQuestion!, id: question.id, question, questionNumber: view.tiebreakResults.length, questionCount: view.lineup.tiebreakers.length, eligibleTeamIds: teamIds, lockedBids: bids, results: [] };
    view.round = null;
  }
  return view;
}
const tie = prizeTieFixture(2);
const overRevealed = structuredClone(over); overRevealed.activeQuestion!.stage = 'bids_revealed'; overRevealed.legalCommands = overRevealed.legalCommands.filter(type => type !== 'bids.reveal' && type !== 'bidding.reopen').concat('price.reveal');
const overAgain = structuredClone(over); overAgain.activeQuestion!.attempt = 2; overAgain.legalCommands = overAgain.legalCommands.filter(type => type !== 'rebid.start');
const ended = hostFixture(); ended.phase = 'ended'; ended.legalCommands = common.filter(type => type !== 'game.end'); ended.legalCommands.push('score.adjust');
const localhost = hostFixture(); localhost.joinUrl = 'http://localhost:3000/play/ABC234';
const preflight = structuredClone(localhost); preflight.registrationOpen = false; preflight.players[0]!.connected = false; preflight.settings.audio.muted = true;
const oneTeam = structuredClone(filling); oneTeam.teams[1]!.memberIds = []; oneTeam.teams[1]!.captainId = null; oneTeam.players = oneTeam.players.filter(player => player.teamId === oneTeam.teams[0]!.id);
const botRestart = hostFixture(); botRestart.players.filter(player => player.isBot).forEach(player => { player.connected = false; });
const botRestartLocked = structuredClone(botRestart); botRestartLocked.registrationOpen = false;
const rechecks = hostFixture();
rechecks.lineup.rounds[0].questions[0]!.product.needsRecheck = true;
rechecks.lineup.rounds[1].questions[0]!.items[0]!.product.retailer = 'Costco Same-Day';
rechecks.lineup.rounds[3].questions[0]!.items[0]!.product.retailer = 'Costco Same-Day';
rechecks.lineup.rounds[3].questions[0]!.items[0]!.product.needsRecheck = true;
const rooms = [{ roomCode: 'ABC234', phase: 'lobby' as const, registrationOpen: true, teamCount: 6, playerCount: 22, createdAt: now, updatedAt: now }];
export const hostStateCatalogue: HostCatalogueEntry[] = [
  { name: 'Signed out', props: { ...hostProps(null), signedIn: false } },
  { name: 'Wrong password', props: { ...hostProps(null), signedIn: false, initialError: 'That password is not correct. Please try again.' } },
  { name: 'Sign-in rate limited', props: { ...hostProps(null), signedIn: false, initialError: loginErrorMessage({ code: 'RATE_LIMITED' }) } },
  { name: 'No rooms', props: hostProps(null) }, { name: 'Existing rooms', props: { ...hostProps(null), rooms } },
  { name: 'Rooms after creation', props: { ...hostProps(null), rooms: [{ ...rooms[0]!, teamCount: 0, playerCount: 0 }] } },
  { name: 'Rooms after returning from the show', props: { ...hostProps(null), rooms: [{ ...rooms[0]!, phase: 'round_intro', registrationOpen: false, updatedAt: now + 60000 }] } },
  { name: 'Lobby empty', props: hostProps(empty) }, { name: 'Lobby filling', props: hostProps(filling) },
  { name: 'Lobby pre-flight ready to start', props: hostProps() },
  { name: 'Lobby pre-flight one populated team and one empty team', props: hostProps(oneTeam) },
  { name: 'Lobby pre-flight needs attention', props: hostProps(preflight) },
  { name: 'Lobby full · 22 players and bots', props: { ...hostProps(), initialPanel: 'roster' } },
  { name: 'Simulated players disconnected after restart', props: { ...hostProps(botRestart), initialPanel: 'roster' } },
  { name: 'Simulated players disconnected with registration locked', props: { ...hostProps(botRestartLocked), initialPanel: 'roster' } },
  { name: 'Lobby simulated captain disconnected', props: hostProps(botRestart) },
  { name: 'Lobby localhost warning', props: hostProps(localhost) },
  { name: 'Settings', props: { ...hostProps(), initialPanel: 'settings' } },
  { name: 'Settings locked during play', props: { ...hostProps(offline), initialPanel: 'settings' } },
  { name: 'Question editor with import errors', props: { ...hostProps(), initialPanel: 'questions', initialImportIssues: [{ path: 'products.0.priceCents', message: 'Expected a positive whole number of cents' }, { path: 'lineup.rounds.0', message: 'Expected five questions' }] } },
  { name: 'Question editor with bank and Costco Same-Day re-checks', props: { ...hostProps(rechecks), initialPanel: 'questions' } },
  { name: 'Question editor · edited room lineup export', props: { ...hostProps(editedLineupFixture()), initialPanel: 'questions' } },
  { name: 'Round introduction', props: hostProps(intro) },
  ...(['single', 'cart', 'higher_lower', 'showcase', 'tiebreaker'] as const).flatMap(type => QUESTION_STAGES.map(stage => ({ name: `${type} · ${stage}`, props: hostProps(questionFixture(type, stage)) }))),
  ...[1, 2, 3].map(step => { const view = questionFixture('showcase', 'presenting'); view.activeQuestion!.presentationStep = step; if (step === 3) view.legalCommands = view.legalCommands.filter(type => type !== 'question.presentNext').concat('bidding.open'); return { name: `Showcase presentation step ${step}`, props: hostProps(view) }; }),
  ...(['cart', 'showcase'] as const).flatMap(type => [1, 2, ...(type === 'showcase' ? [3] : [])].map(count => { const view = questionFixture(type, 'price_reveal'); view.activeQuestion!.revealProgress.revealedItemCount = count; return { name: `${type} revealed ${count} item prices`, props: hostProps(view) }; })),
  ...(['cart', 'showcase'] as const).map(type => { const view = questionFixture(type, 'price_reveal'); view.activeQuestion!.revealProgress.totalRevealed = true; view.activeQuestion!.revealProgress.revealedItemCount = type === 'cart' ? 2 : 3; view.legalCommands = view.legalCommands.filter(type => type !== 'price.revealNext').concat('results.show'); return { name: `${type} total revealed`, props: hostProps(view) }; }),
  { name: 'Paused', props: hostProps(paused) },
  { name: 'All over · rebid offered', props: hostProps(over) },
  { name: 'All over · bids revealed, second chance', props: hostProps(overRevealed) },
  { name: 'All over · second attempt, no rebid', props: hostProps(overAgain) },
  { name: 'Captain offline mid-bidding', props: hostProps(offline) },
  { name: 'Score adjustment dialog', props: { ...hostProps(offline), initialPanel: 'recovery', initialScoreDialog: true } },
  { name: 'Leaderboard', props: hostProps(leaderboard) },
  { name: 'Tie at second after last question', props: hostProps(tie) },
  { name: 'Tie at first after last question', props: hostProps(prizeTieFixture(1)) },
  { name: 'Tie at third after last question', props: hostProps(prizeTieFixture(3)) },
  { name: 'Tie remains after sudden death', props: hostProps(prizeTieFixture(1, 1)) },
  { name: 'Tiebreaker pool exhausted · shared places', props: hostProps(prizeTieFixture(1, 5)) },
  ...FINAL_STEPS.map(step => { const view = hostFixture(); view.phase = 'final'; view.legalCommands = [...common, 'score.adjust', ...(step === 'standings' ? [] : ['final.next' as const])]; view.final = { step, awards: [{ key: 'pricing_psychic', title: 'Pricing Psychic', teamIds: ['team-0'], value: 3, metric: 'count' }], stats: { questionsPlayed, bidsPlaced: questionsPlayed * view.teams.length, exactBids: 3, overbids: 12, closestBids: [], biggestOverbids: [], higherLower: { correct: 18, submitted: 36, possible: 36, accuracy: 0.5 } } }; return { name: `Finale · ${step}`, props: hostProps(view) }; }),
  { name: 'Ended', props: { ...hostProps(ended), initialPanel: 'recovery' } },
  { name: 'Reconnecting', props: { ...hostProps(offline), status: 'reconnecting' } },
  { name: 'Connection refused', props: { ...hostProps(null), selectedRoom: 'ABC234', status: 'refused', reason: { code: 'ROOM_NOT_FOUND', message: 'This room could not be found.' } } },
  { name: 'Phone width during bidding', props: hostProps(questionFixture('single', 'bidding')) },
  { name: 'Phone width · lobby pre-flight', props: hostProps(preflight) },
];
