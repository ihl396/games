import type { Runtime, RuntimeDependencies } from '../contracts/runtime';
import { createRoomManager } from './rooms';
import { createGateway } from './gateway';

export function createRuntime(dependencies: RuntimeDependencies): Runtime {
  const manager = createRoomManager(dependencies);
  const gateway = createGateway(manager.rooms, dependencies.auth);
  return {
    rooms: manager.rooms,
    gateway,
    close() {
      gateway.close();
      manager.close();
    },
  };
}
