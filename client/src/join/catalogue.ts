import type { PublicRoomResponse } from '../../../shared/src/rest';
import { STORAGE_WARNING } from '../core';
import type { JoinScreenProps } from './index';

const room: PublicRoomResponse = { roomCode: 'ABC234', phase: 'lobby', registrationOpen: true, teams: [], canCreateTeam: true };
const base: JoinScreenProps = { lookup: async () => room, continueToRoom: () => undefined, hasSession: () => false };
export const joinStateCatalogue: { name: string; props: JoinScreenProps }[] = [
  { name: 'Enter room code', props: base },
  { name: 'Case and spaces accepted', props: { ...base, initialCode: ' ab c 234 ' } },
  { name: 'Invalid room code', props: { ...base, initialCode: '123', initialError: { code: 'BAD_REQUEST', message: 'Enter the six-character room code on the TV.' } } },
  { name: 'Unknown room', props: { ...base, initialCode: 'XYZ234', initialError: { code: 'ROOM_NOT_FOUND', message: 'We couldn’t find that room. Check the code on the TV and try again.' } } },
  { name: 'Registration closed', props: { ...base, initialCode: 'ABC234', initialRoom: { ...room, registrationOpen: false } } },
  { name: 'Saved session / registration closed', props: { ...base, initialCode: 'ABC234', hasSession: () => true, lookup: async () => ({ ...room, registrationOpen: false }) } },
  { name: 'Server unreachable', props: { ...base, initialCode: 'ABC234', initialError: { code: 'INTERNAL', message: 'Cannot reach the game server. Please try again.' } } },
  { name: 'Storage unavailable', props: { ...base, storageWarning: STORAGE_WARNING } },
];
