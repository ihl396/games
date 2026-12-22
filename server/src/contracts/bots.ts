import type { BotsResponse } from '../../../shared/src/index';

export interface BotsOptions { baseUrl: string; roomCode: string; count: number; seed?: number }
/** Bots join through the public players HTTP route using unique deviceIds starting with shared BOT_DEVICE_ID_PREFIX, then use real player socket credentials. This cosmetic/removal marker grants no permissions. */
export interface BotsController {
  add(options: BotsOptions): Promise<BotsResponse>;
  /** Stops this controller's sockets/timers for the room and returns their known playerIds. The host DELETE bots route then removes every live isBot player through normal host player.remove commands, independently of these ids, including after restart when this controller is empty. */
  remove(roomCode: string): Promise<BotsResponse>;
  close(): Promise<void>;
}
export type BotsFactory = () => BotsController;
