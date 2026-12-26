import { existsSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { DisplayView, HostNetworkResponse, ListRoomsResponse } from '../../shared/src/index';
import { GameHarness, present, teams } from './integration/harness';

describe('real composition', () => {
  it('boots on port 0, initializes the schema and auth, creates real rooms and serves a self-contained SPA', async () => {
    const game = new GameHarness();
    try {
      await game.start();
      expect(new URL(game.baseUrl).port).not.toBe('0');
      const database = new Database(path.join(game.config.dataDir, 'game.sqlite'), { readonly: true });
      try {
        expect(database.pragma('user_version', { simple: true })).toBe(1);
        const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
        expect(tables.map(table => table.name)).toEqual(expect.arrayContaining(['rooms', 'host_sessions', 'bids', 'score_events', 'audit_log', 'question_bank', 'config']));
      } finally { database.close(); }
      const health = await game.json<{ ok: boolean; version: string; uptimeSeconds: number }>('GET', '/api/health');
      expect(health).toMatchObject({ ok: true, version: game.config.version });
      expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
      for (const route of ['/', '/host', `/play/${game.roomCode}`, `/display/${game.roomCode}`]) {
        const page = await game.response('GET', route);
        expect(page.response.status).toBe(200);
        expect(page.text).toContain('<div id="root"></div>');
        expect(page.text).toContain('/assets/client.js');
      }
      const asset = await game.response('GET', '/assets/client.js');
      expect(asset.response.status).toBe(200);
      expect(asset.text).toContain('dataset.loaded');
      expect((await game.json<ListRoomsResponse>('GET', '/api/rooms', undefined, game.hostToken)).rooms).toEqual([
        expect.objectContaining({ roomCode: game.roomCode, phase: 'lobby', playerCount: 0, teamCount: 0 }),
      ]);
      expect(game.host.view.lineup.rounds.map(round => round.questions.length)).toEqual([5, 5, 6, 1]);
      for (const route of ['/api/missing', '/assets/missing.js', '/missing']) expect((await game.response('GET', route)).response.status).toBe(404);
      expect((await game.response('POST', '/api/rooms', {})).response.status).toBe(401);
    } finally { await game.close(); }
    expect(existsSync(game.root)).toBe(false);
  });

  it('uses the actual ephemeral port in the default LAN join URL without mutating caller configuration', async () => {
    const game = new GameHarness();
    game.config.publicUrl = null;
    try {
      await game.start();
      const network = await game.json<HostNetworkResponse>('GET', '/api/host/network', undefined, game.hostToken);
      expect(new URL(network.publicBaseUrl).port).toBe(new URL(game.baseUrl).port);
      expect(game.host.view.joinUrl).toBe(`${network.publicBaseUrl}/play/${game.roomCode}`);
      for (const url of network.lanBaseUrls) expect(new URL(url).port).toBe(new URL(game.baseUrl).port);
      if (network.lanBaseUrls.length) expect(network.lanBaseUrls).toContain(network.publicBaseUrl);
      expect(game.config.port).toBe(0);
    } finally { await game.close(); }
  });

  it('closes live sockets, a running countdown and the listener, and shares concurrent shutdown completion', async () => {
    const game = new GameHarness();
    try {
      await game.start();
      await teams(game);
      const display = await game.connect<DisplayView>({ role: 'display', roomCode: game.roomCode });
      await game.command({ type: 'game.start' });
      await game.command({ type: 'round.begin' });
      await present(game);
      const disconnected = new Promise<string>(resolve => display.socket.once('disconnect', resolve));
      const first = game.app!.close();
      expect(game.app!.close()).toBe(first);
      await first;
      expect(await disconnected).toBe('io server disconnect');
      expect(game.app!.server.listening).toBe(false);
      expect(game.app!.server.address()).toBeNull();
      expect(await new Promise<number>((resolve, reject) => game.app!.server.getConnections((error, count) => error ? reject(error) : resolve(count)))).toBe(0);
      await expect(fetch(`${game.baseUrl}/api/health`)).rejects.toThrow();
      await game.app!.close();
    } finally { await game.close(); }
  });
});
