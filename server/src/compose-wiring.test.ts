import { expect, it, vi } from 'vitest';
import { defaultGameSettings } from '../../shared/src/settings';
import { createAwards } from './awards/index';
import type { Engine } from './contracts/engine';
import { createApp } from './compose';
import { createEngine } from './engine/index';
import { createScoring } from './scoring/index';
import { createPersistenceStore } from './persistence/index';
import { createContentRepository, createHostAuth } from './http/index';
import * as httpModule from './http/index';
import { createRuntime } from './runtime/index';
import { GameHarness } from './integration/harness';
import * as viewsModule from './views/index';

it('starts one configured announcer before listening and shuts it down with the app', async () => {
  const game = new GameHarness();
  const worker = { synthesize: vi.fn(async () => null), close: vi.fn() };
  const start = vi.spyOn(httpModule, 'createAnnouncer').mockReturnValue(worker);
  const http = vi.fn(httpModule.createHttpApp);
  try {
    game.app = createApp({ ...game.config, announcerPython: '/venv/bin/python' }, { http });
    expect(start).toHaveBeenCalledExactlyOnceWith('/venv/bin/python');
    expect(http.mock.calls[0]![0].synthesize).toBe(worker.synthesize);
    expect(worker.close).not.toHaveBeenCalled();
  } finally { start.mockRestore(); await game.close(); }
  expect(worker.close).toHaveBeenCalled();
});

it('passes the engine legality function into real host views', async () => {
  const game = new GameHarness();
  const scoring = createScoring();
  const getLegalHostCommandTypes = vi.fn<Engine['getLegalHostCommandTypes']>(() => ['game.start', 'team.create']);
  const engine = { ...createEngine({ scoring }), getLegalHostCommandTypes };
  const createViews = vi.spyOn(viewsModule, 'createViews');
  try {
    const app = createApp(game.config, { engine, scoring });
    game.app = app;
    expect(createViews).toHaveBeenCalledOnce();
    expect(createViews.mock.calls[0]![0].getLegalHostCommandTypes).toBe(engine.getLegalHostCommandTypes);
    const views = createViews.mock.results[0]!.value as ReturnType<typeof viewsModule.createViews>;
    const store = createPersistenceStore({ dataDir: game.config.dataDir });
    try {
      const content = createContentRepository({ config: game.config, store });
      const result = engine.createRoom({ roomCode: 'ABC234', settings: defaultGameSettings(), lineup: content.resolveLineup() }, {
        now: 1000, nextId: kind => kind, presence: { isPlayerConnected: () => false },
      });
      if (!result.ok) throw new Error(result.error.message);
      const view = views.projectHost(result.state, { serverNow: 1000, presence: {}, mediaBaseUrl: '/media', joinUrl: 'http://party.example/play/ABC234' });
      expect(view.legalCommands).toEqual(['game.start', 'team.create']);
      expect(getLegalHostCommandTypes).toHaveBeenCalledExactlyOnceWith(result.state);
    } finally { store.close(); }
  } finally { createViews.mockRestore(); await game.close(); }
});

for (const stage of ['auth', 'restore', 'attach'] as const) {
  it(`aborts ${stage} initialization and releases partial resources`, async () => {
    const game = new GameHarness();
    const store = createPersistenceStore({ dataDir: game.config.dataDir });
    const config = game.config;
    const scoring = createScoring();
    const engine = createEngine({ scoring });
    const content = createContentRepository({ config, store });
    const auth = createHostAuth({ config, store });
    const views = viewsModule.createViews({ scoring, awards: createAwards(), getLegalHostCommandTypes: engine.getLegalHostCommandTypes });
    const runtime = createRuntime({ config, engine, content, store, auth, views });
    const failure = new Error(`${stage} initialization failed`);
    const initialize = vi.spyOn(auth, 'initialize');
    const restore = vi.spyOn(runtime.rooms, 'restore');
    const realAttach = runtime.gateway.attach.bind(runtime.gateway);
    const attach = vi.spyOn(runtime.gateway, 'attach');
    const closeGateway = vi.spyOn(runtime.gateway, 'close');
    const closeRuntime = vi.spyOn(runtime, 'close');
    const closeStore = vi.spyOn(store, 'close');
    if (stage === 'auth') initialize.mockImplementation(() => { throw failure; });
    if (stage === 'restore') restore.mockImplementation(() => { throw failure; });
    if (stage === 'attach') {
      // Attach a real gateway before failing to prove partial attachment is cleaned up.
      attach.mockRestore();
      vi.spyOn(runtime.gateway, 'attach').mockImplementation(server => { realAttach(server); throw failure; });
    }
    try {
      expect(() => createApp(config, { store, scoring, engine, content, auth, runtime, views })).toThrow(failure);
      expect(initialize).toHaveBeenCalledOnce();
      if (stage === 'auth') expect(restore).not.toHaveBeenCalled();
      if (stage !== 'attach') expect(attach).not.toHaveBeenCalled();
      expect(closeGateway).toHaveBeenCalled();
      expect(closeRuntime).toHaveBeenCalledOnce();
      expect(closeStore).toHaveBeenCalledOnce();
    } finally { await game.close(); }
  });
}
