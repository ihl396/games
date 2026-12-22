import type { BotsController } from '../contracts/bots';
import { HttpError } from '../http/errors';
import { PlayerFleet } from '../../../simulator/players';
import { ProtocolError } from '../../../simulator/protocol';

export function createBotsController(): BotsController {
  const players = new PlayerFleet();
  return {
    async add(options) {
      try { return await players.add(options); } catch (error) {
        if (error instanceof ProtocolError) throw new HttpError(error.code, error.message);
        throw error;
      }
    },
    remove: roomCode => players.remove(roomCode),
    close: () => players.close(),
  };
}
