import { ROUNDS } from '../../../shared/src/index';
import type {
  HostActiveQuestion, HostPlayer, HostView, PlayerView, PublicActiveQuestion, PublicPlayer,
  PublicTeam, QuestionTeaser, ResolvedQuestion, RevealedPrices, SnapshotBase, TeamQuestionResult,
} from '../../../shared/src/index';
import type { ViewExtras, Views, ViewsDependencies } from '../contracts/views';
import type { ActiveQuestion, PlayerState, RoomState, TeamState } from '../domain/room-state';
import {
  copyAward, copyBid, copyBids, copyLeaderboard, copyResult, copySettings, copyStats,
  copyTiebreak, copyTimer, hostLineup, hostQuestion, publicQuestion,
} from './copy';

function liveTeams(state: Readonly<RoomState>): TeamState[] {
  return Object.values(state.teams).filter(team => team.deletedAt === null).sort((a, b) => a.createdAt - b.createdAt);
}

function playerTeam(state: Readonly<RoomState>, player: PlayerState): TeamState | null {
  const team = player.teamId === null ? undefined : state.teams[player.teamId];
  return team?.deletedAt === null && team.memberIds.includes(player.id) ? team : null;
}

function publicPlayer(state: Readonly<RoomState>, player: PlayerState): PublicPlayer {
  return { id: player.id, name: player.name, teamId: playerTeam(state, player)?.id ?? null, isBot: player.isBot };
}

function publicTeam(state: Readonly<RoomState>, team: TeamState): PublicTeam {
  const memberIds = team.memberIds.filter(id => state.players[id]?.removedAt === null && state.players[id]?.teamId === team.id);
  return {
    id: team.id, name: team.name, colour: team.colour, icon: team.icon, memberIds,
    captainId: team.captainId !== null && memberIds.includes(team.captainId) ? team.captainId : null,
    totalPoints: team.totalPoints,
  };
}

function findQuestion(state: Readonly<RoomState>, id: string): ResolvedQuestion {
  const question = state.lineup.rounds.flatMap<ResolvedQuestion>(round => round.questions).find(candidate => candidate.id === id)
    ?? state.lineup.backups.find(candidate => candidate.id === id)
    ?? state.lineup.tiebreakers.find(candidate => candidate.id === id)
    ?? state.history.find(history => history.questionId === id)?.question;
  if (!question) throw new Error(`Active question ${id} is missing from the frozen lineup and history`);
  return question;
}

function teaser(state: Readonly<RoomState>, active: ActiveQuestion, question: ResolvedQuestion): QuestionTeaser {
  const round = state.cursor === null ? undefined : state.lineup.rounds[state.cursor.roundIndex];
  const tiebreaks = state.lineup.tiebreakers;
  const tieIndex = tiebreaks.findIndex(candidate => candidate.id === question.id);
  const historicalTies = state.history.filter(history => history.question.type === 'tiebreaker');
  return {
    id: question.id, type: question.type, roundId: question.type === 'tiebreaker' ? null : round?.id ?? null,
    questionNumber: question.type === 'tiebreaker'
      ? (tieIndex >= 0 ? tieIndex : historicalTies.findIndex(history => history.questionId === question.id)) + 1
      : (state.cursor?.questionIndex ?? 0) + 1,
    questionCount: question.type === 'tiebreaker' ? Math.max(tiebreaks.length, historicalTies.length) : round?.questions.length ?? 0,
    attempt: active.attempt, eligibleTeamIds: active.eligibleTeamIds.filter(id => state.teams[id]?.deletedAt === null),
  };
}

function committedResults(state: Readonly<RoomState>, active: ActiveQuestion): TeamQuestionResult[] {
  const history = state.history.find(entry => entry.questionId === active.questionId && !entry.invalidated && entry.finalAttempt === active.attempt);
  if (!history) throw new Error(`Results for ${active.questionId} have not been committed`);
  return history.results.map(copyResult);
}

export function createViews(dependencies: ViewsDependencies): Views {
  function actualTotal(question: ResolvedQuestion): number {
    return 'items' in question
      ? dependencies.scoring.totalPrice(question.items.map(item => ({ priceCents: item.product.priceCents, quantity: item.quantity })))
      : question.product.priceCents;
  }

  function higherLowerAnswer(question: ResolvedQuestion): 'higher' | 'lower' | null {
    return question.type === 'higher_lower' ? question.product.priceCents > question.proposedPriceCents ? 'higher' : 'lower' : null;
  }

  function revealedPrices(question: ResolvedQuestion, active: ActiveQuestion): RevealedPrices {
    const source = 'items' in question ? question.items : [{ product: question.product, quantity: 1 }];
    const items = source.slice(0, Math.max(0, active.revealProgress.revealedItemCount)).map(item => ({
      productId: item.product.id, unitPriceCents: item.product.priceCents,
      quantity: item.quantity, subtotalCents: item.product.priceCents * item.quantity,
    }));
    if (!active.revealProgress.totalRevealed) return { items, totalRevealed: false };
    if (items.length !== source.length) throw new Error('Cannot reveal the total before every item');
    return { items, totalRevealed: true, actualTotalCents: actualTotal(question), higherLowerAnswer: higherLowerAnswer(question) };
  }

  function publicActive(state: Readonly<RoomState>, extras: ViewExtras): PublicActiveQuestion | null {
    const active = state.activeQuestion;
    if (!active) return null;
    const resolved = findQuestion(state, active.questionId);
    const info = teaser(state, active, resolved);
    if (active.stage === 'preview') return {
      id: info.id, type: info.type, roundId: info.roundId, questionNumber: info.questionNumber,
      questionCount: info.questionCount, attempt: info.attempt, eligibleTeamIds: info.eligibleTeamIds, stage: 'preview',
    };
    const question = publicQuestion(resolved, extras.mediaBaseUrl,
      resolved.type === 'showcase' && active.stage === 'presenting' ? active.presentationStep + 1 : undefined);
    if (active.stage === 'presenting') return {
      id: info.id, type: info.type, roundId: info.roundId, questionNumber: info.questionNumber,
      questionCount: info.questionCount, attempt: info.attempt, eligibleTeamIds: info.eligibleTeamIds,
      stage: 'presenting', question, presentationStep: active.presentationStep,
    };
    const lockedTeamIds = Object.values(active.currentAttempt.lockedBids).map(bid => bid.teamId);
    const timer = copyTimer(active.timer);
    if (active.stage === 'bidding' || active.stage === 'closed') return {
      id: info.id, type: info.type, roundId: info.roundId, questionNumber: info.questionNumber,
      questionCount: info.questionCount, attempt: info.attempt, eligibleTeamIds: info.eligibleTeamIds,
      stage: active.stage, question, presentationStep: active.presentationStep, lockedTeamIds, timer,
    };
    const answers = copyBids(active.currentAttempt);
    const allOver = active.currentAttempt.allOver;
    if (active.stage === 'bids_revealed') return {
      id: info.id, type: info.type, roundId: info.roundId, questionNumber: info.questionNumber,
      questionCount: info.questionCount, attempt: info.attempt, eligibleTeamIds: info.eligibleTeamIds,
      stage: 'bids_revealed', question, presentationStep: active.presentationStep, lockedTeamIds, timer, answers, allOver,
    };
    const prices = revealedPrices(resolved, active);
    if (active.stage === 'price_reveal') return {
      id: info.id, type: info.type, roundId: info.roundId, questionNumber: info.questionNumber,
      questionCount: info.questionCount, attempt: info.attempt, eligibleTeamIds: info.eligibleTeamIds,
      stage: 'price_reveal', question, presentationStep: active.presentationStep, lockedTeamIds, timer, answers, allOver,
      revealedPrices: prices,
    };
    if (!prices.totalRevealed) throw new Error('Cannot show results before the total is revealed');
    return {
      id: info.id, type: info.type, roundId: info.roundId, questionNumber: info.questionNumber,
      questionCount: info.questionCount, attempt: info.attempt, eligibleTeamIds: info.eligibleTeamIds,
      stage: 'results', question, presentationStep: active.presentationStep, lockedTeamIds, timer, answers, allOver,
      revealedPrices: prices, results: committedResults(state, active),
    };
  }

  function hostActive(state: Readonly<RoomState>): HostActiveQuestion | null {
    const active = state.activeQuestion;
    if (!active) return null;
    const question = findQuestion(state, active.questionId);
    const info = teaser(state, active, question);
    return {
      id: info.id, type: info.type, roundId: info.roundId, questionNumber: info.questionNumber,
      questionCount: info.questionCount, attempt: info.attempt, eligibleTeamIds: info.eligibleTeamIds,
      stage: active.stage, question: hostQuestion(question), presentationStep: active.presentationStep,
      revealProgress: { revealedItemCount: active.revealProgress.revealedItemCount, totalRevealed: active.revealProgress.totalRevealed },
      timer: copyTimer(active.timer), lockedBids: copyBids(active.currentAttempt),
      allOver: active.stage === 'preview' || active.stage === 'presenting' || active.stage === 'bidding' ? null : active.currentAttempt.allOver,
      actualTotalCents: actualTotal(question), higherLowerAnswer: higherLowerAnswer(question),
      results: active.stage === 'results' ? committedResults(state, active) : null,
    };
  }

  function base(state: Readonly<RoomState>, extras: ViewExtras): SnapshotBase {
    const teams = liveTeams(state);
    const round = state.cursor === null ? undefined : ROUNDS[state.cursor.roundIndex];
    return {
      roomCode: state.roomCode, version: state.version, serverNow: extras.serverNow,
      phase: state.phase, registrationOpen: state.registrationOpen, settings: copySettings(state.settings),
      teams: teams.map(team => publicTeam(state, team)),
      players: Object.values(state.players).filter(player => player.removedAt === null).map(player => publicPlayer(state, player)),
      leaderboard: dependencies.scoring.rankLeaderboard({
        teams: teams.map(team => ({ teamId: team.id, totalPoints: team.totalPoints })),
        tiebreakResults: state.tiebreakResults.map(copyTiebreak),
      }).map(copyLeaderboard),
      round: round ? { id: round.id, name: round.name, number: state.cursor!.roundIndex + 1 } : null,
      joinUrl: extras.joinUrl,
      final: (state.phase === 'final' || state.phase === 'ended') && state.finalStep !== null ? {
        step: state.finalStep, awards: dependencies.awards.computeAwards(state).map(copyAward),
        stats: copyStats(dependencies.awards.computeGameStats(state)),
      } : null,
      tiebreakResults: state.tiebreakResults.filter(result => result.questionId !== state.activeQuestion?.questionId || state.activeQuestion.stage === 'results').map(copyTiebreak),
    };
  }

  function ownTeam(state: Readonly<RoomState>, player: PlayerState, extras: ViewExtras): PlayerView['ownTeam'] {
    const team = playerTeam(state, player);
    if (!team) return null;
    const attempt = state.activeQuestion?.currentAttempt;
    const locked = attempt?.lockedBids[team.id];
    return {
      teamId: team.id, lockedBid: locked ? copyBid(locked.value) : null,
      suggestions: Object.values(attempt?.suggestions[team.id] ?? {})
        .filter(suggestion => state.players[suggestion.playerId]?.removedAt === null && state.players[suggestion.playerId]?.teamId === team.id)
        .map(suggestion => ({ playerId: suggestion.playerId, value: copyBid(suggestion.value), updatedAt: suggestion.updatedAt })),
      canClaimCaptain: team.captainId !== null && team.captainId !== player.id
        && state.players[team.captainId]?.removedAt === null && extras.presence[team.captainId] !== true,
    };
  }

  return {
    projectHost(state, extras): HostView {
      const common = base(state, extras);
      const players: HostPlayer[] = Object.values(state.players).filter(player => player.removedAt === null).map(player => ({
        id: player.id, name: player.name, teamId: playerTeam(state, player)?.id ?? null, isBot: player.isBot,
        connected: extras.presence[player.id] === true, joinedAt: player.joinedAt,
        hasSession: player.tokenHash.length > 0, rejoinExpiresAt: player.rejoin?.expiresAt ?? null,
      }));
      return {
        role: 'host', roomCode: common.roomCode, version: common.version, serverNow: common.serverNow,
        phase: common.phase, registrationOpen: common.registrationOpen, settings: common.settings,
        teams: common.teams, players, leaderboard: common.leaderboard, round: common.round,
        joinUrl: common.joinUrl, final: common.final, tiebreakResults: common.tiebreakResults,
        activeQuestion: hostActive(state), lineup: hostLineup(state.lineup),
        auditLog: state.auditLog.map(entry => ({
          id: entry.id, at: entry.at, actor: entry.actor.role === 'player' ? `player:${entry.actor.playerId}` : entry.actor.role,
          action: entry.action, detail: entry.detail,
        })),
        history: state.history.map(history => ({
          question: hostQuestion(history.question), invalidated: history.invalidated,
          attempts: history.attempts.map(attempt => ({ attempt: attempt.number, bids: copyBids(attempt), allOver: attempt.allOver })),
          results: history.resultSetId !== null || !history.invalidated ? history.results.map(copyResult) : null,
        })),
        legalCommands: dependencies.getLegalHostCommandTypes(state).map(type => type),
      };
    },
    projectDisplay(state, extras) {
      const common = base(state, extras);
      return {
        role: 'display', roomCode: common.roomCode, version: common.version, serverNow: common.serverNow,
        phase: common.phase, registrationOpen: common.registrationOpen, settings: common.settings,
        teams: common.teams, players: common.players, leaderboard: common.leaderboard, round: common.round,
        joinUrl: common.joinUrl, final: common.final, tiebreakResults: common.tiebreakResults,
        activeQuestion: publicActive(state, extras),
      };
    },
    projectPlayer(state, playerId, extras) {
      const player = Object.hasOwn(state.players, playerId) ? state.players[playerId] : undefined;
      if (!player || player.removedAt !== null) throw new Error(`Unknown or removed player: ${playerId}`);
      const common = base(state, extras);
      return {
        role: 'player', playerId: player.id, roomCode: common.roomCode, version: common.version, serverNow: common.serverNow,
        phase: common.phase, registrationOpen: common.registrationOpen, settings: common.settings,
        teams: common.teams, players: common.players, leaderboard: common.leaderboard, round: common.round,
        joinUrl: common.joinUrl, final: common.final, tiebreakResults: common.tiebreakResults,
        activeQuestion: publicActive(state, extras), ownTeam: ownTeam(state, player, extras),
      };
    },
  };
}
