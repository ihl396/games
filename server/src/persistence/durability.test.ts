import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createFixtureBank } from '../../../shared/src/testing/index';
import { FIXTURE_NOW } from '../testing/context';
import { ROOM_FIXTURE_FACTORIES } from '../testing/fixtures';
import { createPersistenceStore } from './index';

it('recovers every acknowledged fixture save after SIGKILL without closing the writing store', async () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'price-crash-'));
  const session = { id: 'host', tokenHash: 'a'.repeat(64), createdAt: FIXTURE_NOW, expiresAt: null };
  const program = `
    import { createPersistenceStore } from ${JSON.stringify(new URL('./index.ts', import.meta.url).href)};
    import { ROOM_FIXTURE_FACTORIES } from ${JSON.stringify(new URL('../testing/fixtures.ts', import.meta.url).href)};
    import { createFixtureBank } from ${JSON.stringify(new URL('../../../shared/src/testing/index.ts', import.meta.url).href)};
    const store = createPersistenceStore({ dataDir: process.env.PERSISTENCE_TEST_DIRECTORY });
    for (const [index, create] of Object.values(ROOM_FIXTURE_FACTORIES).entries()) {
      const state = create(); state.roomCode = 'ABC23' + (index + 2);
      store.saveRoom(state);
    }
    const bank = createFixtureBank(); bank.products[0].name = 'Crash-saved override';
    store.saveBank(bank);
    store.saveHostSession(${JSON.stringify(session)});
    store.setConfig('host-password', 'persisted-test-password');
    process.send('saved');
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', program], {
    env: { ...process.env, PERSISTENCE_TEST_DIRECTORY: dataDir },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'], timeout: 10_000, killSignal: 'SIGKILL',
  });
  let stderr = '';
  child.stderr!.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  const exited = once(child, 'exit');
  try {
    const [message] = await Promise.race([
      once(child, 'message'),
      exited.then(([code, signal]) => { throw new Error(`Crash writer exited before saving (${String(code)}, ${String(signal)}): ${stderr}`); }),
    ]);
    expect(message).toBe('saved');
    expect(existsSync(path.join(dataDir, 'game.sqlite-wal'))).toBe(true);
    child.kill('SIGKILL');
    expect(await exited).toEqual([null, 'SIGKILL']);
    const reopened = createPersistenceStore({ dataDir });
    try {
      const expected = Object.values(ROOM_FIXTURE_FACTORIES).map((create, index) => {
        const state = create(); state.roomCode = `ABC23${index + 2}`;
        return state;
      });
      for (const state of expected) expect(reopened.loadRoom(state.roomCode)).toStrictEqual(state);
      expect(reopened.loadNonEndedRooms()).toStrictEqual(expected.filter(state => state.phase !== 'ended'));
      const bank = createFixtureBank(); bank.products[0]!.name = 'Crash-saved override';
      expect(reopened.loadBank(createFixtureBank())).toStrictEqual(bank);
      expect(reopened.findHostSession(session.tokenHash)).toStrictEqual(session);
      expect(reopened.getConfig('host-password')).toBe('persisted-test-password');
      reopened.saveRoom(expected[0]!);
    } finally { reopened.close(); reopened.close(); }
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; }
    rmSync(dataDir, { recursive: true, force: true });
  }
}, 15_000);
