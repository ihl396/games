import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseArgs } from './cli';
import { command, createRoom, startServer } from './test-support';

describe('simulator CLI', () => {
  it('supports help, remote rooms, seeds and unattended password/environment modes', () => {
    expect(parseArgs(['--help']).help).toBe(true);
    expect(parseArgs(['--url', 'http://192.168.1.10:3000', '--room', 'abc234', '--players', '22', '--seed', '-12'])).toMatchObject({ room: 'ABC234', players: 22, seed: -12 });
    expect(parseArgs(['--host-password', 'secret', '--seconds', '1'])).toMatchObject({ password: 'secret', seconds: 1 });
    expect(parseArgs(['--demo'], { HOST_PASSWORD: 'secret' })).toMatchObject({ password: 'secret' });
  });
  it('rejects ambiguous modes, invalid bounds and incomplete or unknown options', () => {
    for (const args of [[], ['--demo'], ['--room', 'ABC234', '--host-password', 'secret'], ['--room'], ['--wat'], ['--room', 'ABC234', '--players', '81'], ['--room', 'ABC234', '--seed', '1.5'], ['--room', 'ABC234', '--url', 'file:///tmp/server'], ['--host-password', 'secret', '--players', '1']]) {
      expect(() => parseArgs(args, {})).toThrow();
    }
  });
  it('runs through the frozen npm launcher, prints help, and exits non-zero for invalid arguments', async () => {
    const execute = promisify(execFile);
    const launcher = ['node_modules/tsx/dist/cli.mjs', 'server/src/simulate.ts'];
    const help = await execute(process.execPath, [...launcher, '--help'], { timeout: 10_000 });
    expect(help.stdout).toContain('Christmas Price Party simulator');
    expect(help.stdout).toContain('--host-password');
    await expect(execute(process.execPath, [...launcher, '--players', 'broken'], { timeout: 10_000 })).rejects.toMatchObject({ code: 1 });
  });
  it('plays as a remote process, exits at game end, and closes sockets on interruption or failure', async () => {
    const server = await startServer();
    const execute = promisify(execFile);
    try {
      for (const interrupted of [false, true]) {
        const { host, roomCode } = await createRoom(server.url);
        const running = execute(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server/src/simulate.ts', '--url', server.url, '--room', roomCode, '--players', '2'], { timeout: 15_000 });
        // Attach a rejection handler immediately; a failed child must never become unhandled.
        const result = running.then(output => ({ code: 0, stdout: output.stdout }), error => ({ code: Number(error.code), stdout: String(error.stdout) }));
        try {
          await host.waitFor(view => view.players.length === 2 && view.players.every(player => player.connected && player.teamId));
          if (interrupted) running.child.kill('SIGINT');
          else await command(host, { type: 'game.end' });
          expect((await result).code).toBe(interrupted ? 130 : 0);
          await host.waitFor(view => view.players.every(player => !player.connected));
        } finally { running.child.kill(); host.stop(); }
      }
      await expect(execute(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server/src/simulate.ts', '--url', server.url, '--room', 'ZZZZZZ'], { timeout: 10_000 })).rejects.toMatchObject({ code: 1 });
    } finally { await server.close(); }
  }, 40_000);
});
