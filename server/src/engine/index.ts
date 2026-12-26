import { bidValueSchema, hostCommandSchema, normaliseRoomCode, playerCommandSchema, ROUNDS } from '../../../shared/src/index';
import type { HostCommand, PlayerCommand } from '../../../shared/src/index';
import type { Engine, EngineContext, EngineDependencies, TransitionResult } from '../contracts/engine';
import type { AuditEntry, RoomState } from '../domain/room-state';
import { audit, currentQuestion, fingerprint, getPlayer, getTeam, guarded, notice, requireRule, requireTiebreakPlace } from './common';
import type { Transition } from './common';
import { applyFlow, closeBidding } from './flow';
import { getLegalHostCommandTypes, legalHostType } from './legality';
import { createTeam, movePlayer, removePlayer, requireSelfService, setCaptain, uniqueName, validateToken } from './roster';
import { editLineup, updateSettings, validateSetup } from './setup';

/** No retry lifetime exists in the wire contract. Never evict: fail closed at
 * this cap, while continuing to acknowledge every previously receipted retry. */
export const MAX_COMMAND_RECEIPTS = 32_768;

export function createEngine({ scoring }: EngineDependencies): Engine {
  function transact<T = undefined>(input: Readonly<RoomState>, context: EngineContext, operation: (tx: Transition) => T,
    actor: AuditEntry['actor'] = { role: 'system' }, command?: HostCommand | PlayerCommand): TransitionResult<T> {
    return guarded(() => {
      const actorKey = actor.role === 'host' ? `host:${actor.sessionId}` : actor.role === 'player' ? `player:${actor.playerId}` : 'system';
      const signature = command ? fingerprint(command) : null;
      if (command) {
        const receipt = input.commandReceipts.find(receipt => receipt.actorKey === actorKey && receipt.commandId === command.commandId);
        if (receipt) {
          requireRule(receipt.fingerprint === signature, 'CONFLICT', 'This command id was already used for a different payload.');
          return { ok: true, state: input, changed: false, notices: [] };
        }
      }
      const state: RoomState = structuredClone(input);
      const tx: Transition = { state, context, scoring, actor, commandId: command?.commandId ?? null, notices: [] };
      const data = operation(tx);
      // A fresh semantic no-op must leave the entire graph unchanged. The frozen
      // contract has no channel to persist its receipt without making it a change.
      if (!tx.notices.length && fingerprint(state) === fingerprint(input)) return { ok: true, state: input, notices: [], changed: false, ...(data === undefined ? {} : { data }) };
      if (command) {
        requireRule(input.commandReceipts.length < MAX_COMMAND_RECEIPTS, 'RATE_LIMITED', 'The room command receipt capacity has been reached. Create a new room.');
        state.commandReceipts.push({ actorKey, commandId: command.commandId, at: context.now, fingerprint: signature!, data: null });
      }
      state.version = input.version + 1;
      state.updatedAt = context.now;
      state.lastSavedAt = context.now;
      return { ok: true, state, notices: tx.notices, changed: true, ...(data === undefined ? {} : { data }) };
    });
  }
  return {
    getLegalHostCommandTypes,
    createRoom(input, context) {
      return guarded(() => {
        const state: RoomState = {
          schemaVersion: 1, roomCode: normaliseRoomCode(input.roomCode), version: 1, createdAt: context.now, updatedAt: context.now, lastSavedAt: context.now,
          scoreRevision: 0, settings: structuredClone(input.settings), registrationOpen: true, phase: 'lobby', teams: {}, players: {}, lineup: structuredClone(input.lineup), cartSlots: ROUNDS[1].count,
          cursor: null, activeQuestion: null, history: [], scoreLedger: [], tiebreakResults: [], finalStep: null, auditLog: [], commandReceipts: [],
        };
        validateSetup(state);
        return { ok: true, state, notices: [], changed: true };
      });
    },
    registerPlayer(input, registration, context) {
      return transact(input, context, tx => {
        const { state } = tx;
        const players = Object.values(state.players);
        const previous = players.find(player => player.deviceId === registration.deviceId);
        const existing = previous?.removedAt === null ? previous : undefined;
        validateToken(state, registration.tokenHash, existing?.id);
        if (existing) {
          existing.tokenHash = registration.tokenHash;
          return { playerId: existing.id, existing: true };
        }
        requireRule(state.phase !== 'ended', 'INVALID_STATE', 'The game has ended.');
        requireRule(state.registrationOpen, 'REGISTRATION_CLOSED', 'Registration is closed.');
        requireRule(registration.deviceId.length > 0 && registration.deviceId.length <= 128, 'BAD_REQUEST', 'Invalid device id.');
        const name = uniqueName(state, registration.name, 'player');
        if (previous) {
          // Release the phone's binding while keeping device ids unique even
          // across tombstones, as required by the persisted-state invariant.
          let retiredDeviceId = `removed:${previous.id}`;
          while (players.some(player => player.deviceId === retiredDeviceId)) retiredDeviceId += ':';
          previous.deviceId = retiredDeviceId;
        }
        const id = context.nextId('player');
        state.players[id] = { id, name, removedAt: null, deviceId: registration.deviceId, tokenHash: registration.tokenHash, joinedAt: context.now, teamJoinedAt: null, teamId: null, isBot: registration.isBot, rejoin: null };
        notice(tx, { type: 'player.joined', playerId: id });
        return { playerId: id, existing: false };
      });
    },
    applyHostCommand(input, command, actor, context) {
      return transact<undefined>(input, context, tx => {
        const parsed = hostCommandSchema.safeParse(command);
        requireRule(parsed.success, 'BAD_REQUEST', 'Malformed host command.');
        const cmd = parsed.data;
        requireRule(legalHostType(tx.state, cmd.type), 'INVALID_STATE', 'This command is not available in the current phase or stage.');
        const { state } = tx;
        switch (cmd.type) {
          case 'settings.update': updateSettings(tx, cmd); return;
          case 'registration.set':
            if (state.registrationOpen !== cmd.open) { state.registrationOpen = cmd.open; notice(tx, { type: cmd.open ? 'registration.opened' : 'registration.locked' }); }
            return;
          case 'team.create': createTeam(tx, cmd.name); return;
          case 'team.rename': {
            const team = getTeam(state, cmd.teamId);
            const name = uniqueName(state, cmd.name, 'team', team.id);
            if (team.name !== name) { team.name = name; notice(tx, { type: 'team.updated', teamId: team.id }); }
            return;
          }
          case 'team.delete': {
            const team = getTeam(state, cmd.teamId);
            requireRule(team.memberIds.length === 0, 'CONFLICT', 'Only empty teams can be deleted.');
            // Deleting a participant would change the active tiebreak group.
            requireRule(!state.activeQuestion?.tiebreakPlace || !state.activeQuestion.eligibleTeamIds.includes(team.id), 'CONFLICT', 'Finish or invalidate the tiebreak before deleting its teams.');
            team.deletedAt = context.now;
            requireTiebreakPlace(state);
            notice(tx, { type: 'team.updated', teamId: team.id }); return;
          }
          case 'player.move': movePlayer(tx, cmd.playerId, cmd.teamId); return;
          case 'player.remove': removePlayer(tx, cmd.playerId); return;
          case 'player.rename': {
            const player = getPlayer(state, cmd.playerId);
            const name = uniqueName(state, cmd.name, 'player', player.id);
            if (player.name !== name) { player.name = name; if (player.teamId) notice(tx, { type: 'team.updated', teamId: player.teamId }); }
            return;
          }
          case 'captain.set': setCaptain(tx, cmd.teamId, cmd.playerId); return;
          case 'player.issueRejoin': {
            const player = getPlayer(state, cmd.playerId);
            const credential = context.rejoinCredential;
            requireRule(credential && /^[a-f0-9]{64}$/.test(credential.tokenHash) && Number.isSafeInteger(credential.expiresAt) && credential.expiresAt > context.now, 'BAD_REQUEST', 'A hashed, unexpired rejoin credential is required.');
            requireRule(!Object.values(state.players).some(other => other.id !== player.id && other.rejoin?.tokenHash === credential.tokenHash), 'CONFLICT', 'That rejoin credential is already assigned.');
            player.rejoin = structuredClone(credential);
            audit(tx, cmd.type, 'One-time rejoin credential issued.', { kind: 'player', playerId: player.id });
            return;
          }
          case 'lineup.reload': case 'lineup.move': case 'lineup.reorder': case 'lineup.swap': case 'lineup.editProduct': case 'lineup.editQuestion': editLineup(tx, cmd); return;
          case 'display.reload': tx.notices.push({ id: context.nextId('notice'), at: context.now, audience: { kind: 'display' }, event: { type: 'display.reload' } }); return;
          default: applyFlow(tx, cmd);
        }
      }, { role: 'host', sessionId: actor.sessionId }, command);
    },
    applyPlayerCommand(input, playerId, command, context) {
      return transact<undefined>(input, context, tx => {
        const parsed = playerCommandSchema.safeParse(command);
        requireRule(parsed.success, command.type === 'bid.submit' || command.type === 'suggestion.set' ? 'INVALID_BID' : 'BAD_REQUEST', 'Malformed player command.');
        const cmd = parsed.data;
        const { state } = tx;
        const player = getPlayer(state, playerId);
        switch (cmd.type) {
          case 'team.create': requireSelfService(tx, playerId); movePlayer(tx, playerId, createTeam(tx, cmd.name)); return;
          case 'team.join': requireSelfService(tx, playerId); movePlayer(tx, playerId, cmd.teamId); return;
          case 'team.leave': requireSelfService(tx, playerId, true); movePlayer(tx, playerId, null); return;
          case 'captain.claim': {
            requireRule(player.teamId, 'NOT_ON_TEAM', 'Join a team first.');
            const team = getTeam(state, player.teamId);
            requireRule(!context.presence.isPlayerConnected(team.captainId!), 'FORBIDDEN', 'The current captain is still connected.');
            setCaptain(tx, team.id, playerId); return;
          }
          case 'suggestion.set': case 'bid.submit': {
            const active = state.activeQuestion;
            requireRule(state.phase === 'question' && active?.stage === 'bidding', 'BIDDING_CLOSED', 'Bidding is closed.');
            requireRule(player.teamId, 'NOT_ON_TEAM', 'Join a team first.');
            const team = getTeam(state, player.teamId);
            requireRule(active.eligibleTeamIds.includes(team.id), 'NOT_ELIGIBLE', 'This team is not eligible for this question.');
            if (cmd.type === 'bid.submit') requireRule(team.captainId === playerId, 'NOT_CAPTAIN', 'Only the captain can lock the team bid.');
            requireRule(active.timer.status !== 'paused', 'PAUSED', 'The countdown is paused.');
            requireRule(active.timer.status === 'running' && context.now <= active.timer.deadlineAt + state.settings.bidGraceMs, 'BIDDING_CLOSED', 'The bidding deadline has passed.');
            const question = currentQuestion(state);
            requireRule(bidValueSchema.safeParse(cmd.value).success && cmd.value.kind === (question.type === 'higher_lower' ? 'choice' : 'price'), 'INVALID_BID', 'The answer does not match this question type.');
            if (cmd.type === 'suggestion.set') {
              const suggestions = active.currentAttempt.suggestions[team.id] ??= {};
              if (suggestions[playerId] && fingerprint(suggestions[playerId]!.value) === fingerprint(cmd.value)) return;
              suggestions[playerId] = { playerId, value: structuredClone(cmd.value), updatedAt: context.now };
              tx.notices.push({ id: context.nextId('notice'), at: context.now, audience: { kind: 'team', teamId: team.id }, event: { type: 'suggestion.received', questionId: question.id, playerId } });
              return;
            }
            const locked = active.currentAttempt.lockedBids[team.id];
            if (locked) { requireRule(fingerprint(locked.value) === fingerprint(cmd.value), 'ALREADY_LOCKED', 'This team has already locked a different bid.'); return; }
            active.currentAttempt.lockedBids[team.id] = { teamId: team.id, playerId, value: structuredClone(cmd.value), lockedAt: context.now };
            notice(tx, { type: 'bid.locked', questionId: question.id, teamId: team.id, attempt: active.attempt });
            return;
          }
        }
      }, { role: 'player', playerId }, command);
    },
    applySystemEvent(input, event, context) {
      return transact<undefined>(input, context, tx => {
        const active = tx.state.activeQuestion;
        switch (event.type) {
          case 'countdown.expired':
            if (tx.state.phase !== 'question' || !active || active.stage !== 'bidding' || active.timer.status !== 'running' || active.questionId !== event.questionId || active.attempt !== event.attempt || active.timer.deadlineAt !== event.deadlineAt || context.now < event.deadlineAt + tx.state.settings.bidGraceMs) return;
            closeBidding(tx); return;
          case 'room.restored':
            if (tx.state.phase !== 'ended' && active?.timer.status === 'running') {
              active.timer = { status: 'paused', durationMs: active.timer.durationMs, remainingMs: Math.max(0, active.timer.deadlineAt - input.lastSavedAt) };
              audit(tx, event.type, 'Running countdown paused after restart.');
            }
            return;
          case 'player.rejoined': {
            const player = getPlayer(tx.state, event.playerId);
            requireRule(player.rejoin && player.rejoin.tokenHash === event.rejoinTokenHash && context.now < player.rejoin.expiresAt, 'UNAUTHORIZED', 'Rejoin credential is invalid, expired, or already consumed.');
            validateToken(tx.state, event.newTokenHash, player.id);
            player.tokenHash = event.newTokenHash; player.rejoin = null;
            audit(tx, event.type, 'One-time rejoin credential consumed.', { kind: 'player', playerId: player.id });
            return;
          }
        }
      });
    },
  };
}
