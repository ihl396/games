import { nameKey, sanitiseName, TEAM_COLOUR_KEYS, TEAM_ICON_KEYS } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';
import { getPlayer, getTeam, liveTeams, notice, requireRule, requireTiebreakPlace } from './common';
import type { Transition } from './common';

export function uniqueName(state: RoomState, raw: string, kind: 'player' | 'team', exceptId?: string): string {
  const name = sanitiseName(raw, kind);
  requireRule(name.length > 0, 'NAME_INVALID', 'Enter a name containing visible characters.');
  const names = kind === 'player' ? Object.values(state.players).filter(player => player.removedAt === null) : liveTeams(state);
  requireRule(!names.some(entity => entity.id !== exceptId && nameKey(entity.name) === nameKey(name)), kind === 'player' ? 'NAME_TAKEN' : 'TEAM_NAME_TAKEN', 'That name is already in use.');
  return name;
}
export function createTeam(tx: Transition, rawName: string): string {
  const { state, context } = tx;
  requireRule(liveTeams(state).length < state.settings.maxTeams, 'TEAM_LIMIT_REACHED', 'The room has reached its team limit.');
  const name = uniqueName(state, rawName, 'team');
  // Continue in creation order, wrapping and reusing only slots vacated by tombstones.
  const start = Object.keys(state.teams).length % TEAM_COLOUR_KEYS.length;
  const slot = Array.from({ length: 10 }, (_, offset) => (start + offset) % 10).find(index => liveTeams(state).every(team => team.colour !== TEAM_COLOUR_KEYS[index] && team.icon !== TEAM_ICON_KEYS[index]))!;
  const id = context.nextId('team');
  state.teams[id] = { id, name, deletedAt: null, colour: TEAM_COLOUR_KEYS[slot]!, icon: TEAM_ICON_KEYS[slot]!, createdAt: context.now, memberIds: [], captainId: null, totalPoints: 0 };
  requireTiebreakPlace(state);
  notice(tx, { type: 'team.updated', teamId: id });
  return id;
}
export function setCaptain(tx: Transition, teamId: string, playerId: string): void {
  const team = getTeam(tx.state, teamId);
  requireRule(team.memberIds.includes(playerId), 'NOT_ON_TEAM', 'The captain must be a member of this team.');
  if (team.captainId === playerId) return;
  team.captainId = playerId;
  notice(tx, { type: 'captain.changed', teamId, playerId });
}
export function movePlayer(tx: Transition, playerId: string, teamId: string | null): void {
  const { state, context } = tx;
  const player = getPlayer(state, playerId);
  const target = teamId === null ? null : getTeam(state, teamId);
  if (player.teamId === teamId) return;
  requireRule(!target || target.memberIds.length < state.settings.teamCapacity, 'TEAM_FULL', 'This team is full.');
  if (player.teamId !== null) {
    const old = getTeam(state, player.teamId);
    old.memberIds = old.memberIds.filter(id => id !== playerId);
    if (old.captainId === playerId) {
      old.captainId = old.memberIds[0] ?? null;
      notice(tx, { type: 'captain.changed', teamId: old.id, playerId: old.captainId });
    }
    if (state.activeQuestion) delete state.activeQuestion.currentAttempt.suggestions[old.id]?.[playerId];
    notice(tx, { type: 'team.updated', teamId: old.id });
  }
  player.teamId = teamId;
  player.teamJoinedAt = target ? context.now : null;
  if (target) {
    target.memberIds.push(playerId);
    if (target.captainId === null) {
      target.captainId = playerId;
      notice(tx, { type: 'captain.changed', teamId: target.id, playerId });
    }
    notice(tx, { type: 'team.updated', teamId: target.id });
  }
}
export function removePlayer(tx: Transition, playerId: string): void {
  const player = getPlayer(tx.state, playerId);
  movePlayer(tx, playerId, null);
  if (tx.state.activeQuestion) for (const suggestions of Object.values(tx.state.activeQuestion.currentAttempt.suggestions)) delete suggestions[playerId];
  player.removedAt = tx.context.now;
  player.rejoin = null;
  notice(tx, { type: 'player.left', playerId });
}
export function requireSelfService(tx: Transition, playerId: string, leaving = false): void {
  const player = getPlayer(tx.state, playerId);
  requireRule(tx.state.phase === 'lobby' || (!leaving && player.teamId === null && tx.state.phase !== 'ended'), 'INVALID_STATE', 'Players can switch teams only in the lobby.');
  requireRule(tx.state.registrationOpen, 'REGISTRATION_CLOSED', 'Registration is closed.');
}
export function validateToken(state: RoomState, hash: string, playerId?: string): void {
  requireRule(/^[a-f0-9]{64}$/.test(hash), 'BAD_REQUEST', 'Expected a SHA-256 credential hash.');
  requireRule(!Object.values(state.players).some(player => player.id !== playerId && player.tokenHash === hash), 'CONFLICT', 'That credential is already assigned.');
}
