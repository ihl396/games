import type { DisplayView, HostView, PlayerView } from '../../../shared/src/index';
import type { RoomState } from '../domain/room-state';
import type { Awards } from './awards';
import type { Engine } from './engine';
import type { Scoring } from './scoring';

export interface ViewExtras { presence: Readonly<Record<string, boolean>>; joinUrl: string; serverNow: number; mediaBaseUrl: string }
export interface Views {
  /** Populate legalCommands by calling the injected engine query; never derive a second legality table. */
  projectHost(state: Readonly<RoomState>, extras: ViewExtras): HostView;
  projectDisplay(state: Readonly<RoomState>, extras: ViewExtras): DisplayView;
  /** Unknown/removed player ids throw, never project another player's private state. */
  projectPlayer(state: Readonly<RoomState>, playerId: string, extras: ViewExtras): PlayerView;
}
export interface ViewsDependencies {
  scoring: Scoring; awards: Awards;
  /** Engine-owned INVALID_STATE legality query, forwarded directly into HostView.legalCommands. */
  getLegalHostCommandTypes: Engine['getLegalHostCommandTypes'];
}
export type ViewsFactory = (dependencies: ViewsDependencies) => Views;
