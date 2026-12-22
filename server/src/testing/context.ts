import type { EngineContext } from '../contracts/engine';

export const FIXTURE_NOW = 1_800_000_000_000;
export interface TestContext {
  context(): EngineContext;
  advance(milliseconds: number): EngineContext;
  setConnected(playerId: string, connected: boolean): void;
}
export function createTestContext(initialNow = FIXTURE_NOW): TestContext {
  let now = initialNow;
  let sequence = 0;
  const connectedPlayers = new Set<string>();
  const context = (): EngineContext => ({ now, nextId: kind => `${kind}-${++sequence}`, presence: { isPlayerConnected: playerId => connectedPlayers.has(playerId) } });
  return {
    context,
    advance(milliseconds) {
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) throw new RangeError('Advance must be non-negative integer milliseconds');
      now += milliseconds;
      return context();
    },
    setConnected(playerId, connected) { if (connected) connectedPlayers.add(playerId); else connectedPlayers.delete(playerId); },
  };
}
