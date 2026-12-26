import { createServer } from 'node:http';
import type { Server } from 'node:http';
import type { Express } from 'express';
import type { AppConfig } from './config';
import type { Awards, BotsController, ContentRepository, Engine, HostAuth, HttpFactory, PersistenceStore, Runtime, Scoring, Views } from './contracts/index';
import { createEngine } from './engine/index';
import { createScoring } from './scoring/index';
import { createAwards } from './awards/index';
import { createViews } from './views/index';
import { createPersistenceStore } from './persistence/index';
import { createRuntime } from './runtime/index';
import { createBotsController } from './bots/index';
import { createAnnouncer, createContentRepository, createHostAuth, createHttpApp } from './http/index';

export interface AppOverrides { scoring?: Scoring; awards?: Awards; engine?: Engine; views?: Views; store?: PersistenceStore; content?: ContentRepository; auth?: HostAuth; runtime?: Runtime; bots?: BotsController; http?: HttpFactory }
export interface ComposedApp { app: Express; server: Server; close(): Promise<void> }
export function createApp(config: AppConfig, overrides: AppOverrides = {}): ComposedApp {
  // Keep the caller's configuration intact while sharing the eventual bound port with modules.
  config = { ...config };
  const store = overrides.store ?? createPersistenceStore({ dataDir: config.dataDir });
  let runtime: Runtime | undefined;
  let announcer: ReturnType<typeof createAnnouncer> | undefined;
  try {
    const scoring = overrides.scoring ?? createScoring();
    const awards = overrides.awards ?? createAwards();
    const engine = overrides.engine ?? createEngine({ scoring });
    const views = overrides.views ?? createViews({ scoring, awards, getLegalHostCommandTypes: engine.getLegalHostCommandTypes });
    const content = overrides.content ?? createContentRepository({ config, store });
    const auth = overrides.auth ?? createHostAuth({ config, store });
    runtime = overrides.runtime ?? createRuntime({ config, engine, views, store, content, auth });
    const running = runtime;
    auth.initialize();
    running.rooms.restore();
    const bots = overrides.bots ?? createBotsController();
    if (config.announcerPython) announcer = createAnnouncer(config.announcerPython);
    const app = (overrides.http ?? createHttpApp)({ config, runtime, content, auth, bots, ...(announcer && { synthesize: announcer.synthesize }) });
    const server = createServer(app);
    if (announcer) server.once('close', announcer.close);
    server.once('listening', () => {
      const address = server.address();
      if (address && typeof address === 'object') config.port = address.port;
    });
    running.gateway.attach(server);
    let closing: Promise<void> | undefined;
    return {
      app, server,
      close() {
        return closing ??= (async () => {
          announcer?.close();
          try { await bots.close(); } finally {
            try {
              try { running.gateway.close(); } finally { running.close(); }
            } finally {
              try {
                if (server.listening) await new Promise<void>((resolve, reject) => {
                  server.close(error => error ? reject(error) : resolve());
                  server.closeIdleConnections();
                });
              } finally { store.close(); }
            }
          }
        })();
      },
    };
  } catch (error) {
    // Release partially initialized timers/sockets too, without hiding the boot failure.
    announcer?.close();
    try { runtime?.gateway.close(); } catch { /* Preserve the initialization error. */ }
    try { runtime?.close(); } catch { /* Preserve the initialization error. */ }
    try { store.close(); } catch { /* Preserve the initialization error. */ }
    throw error;
  }
}
