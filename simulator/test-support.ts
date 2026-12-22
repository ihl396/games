import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { createApp } from '../server/src/compose';
import { readConfig } from '../server/src/config';
import { createFixtureBank } from '../shared/src/testing/bank';
import type { CreateRoomResponse, HostLoginResponse } from '../shared/src/index';
import { ProtocolSession, requestJson, type HostInput } from './protocol';

export const PASSWORD = process.env.PARTY_SIM_TEST_PASSWORD || randomUUID();
export async function startServer() {
  const directory = mkdtempSync(path.join(tmpdir(), 'price-bots-'));
  const contentDir = path.join(directory, 'content');
  mkdirSync(path.join(contentDir, 'images'), { recursive: true });
  writeFileSync(path.join(contentDir, 'bank.json'), JSON.stringify(createFixtureBank()));
  const config = { ...readConfig({ PORT: '0', HOST: '127.0.0.1', HOST_PASSWORD: PASSWORD, DATA_DIR: path.join(directory, 'data') }), contentDir, clientDistDir: path.join(directory, 'client') };
  let app = createApp(config);
  const listen = async (port: number) => {
    await new Promise<void>((resolve, reject) => { app.server.once('error', reject); app.server.listen(port, '127.0.0.1', resolve); });
    return (app.server.address() as AddressInfo).port;
  };
  const port = await listen(0);
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    async restart() { await app.close(); app = createApp(config); await listen(port); },
    async close() { await app.close(); rmSync(directory, { recursive: true, force: true }); },
  };
}

export async function startIsolatedServer() {
  const child = fork(new URL('./server-process.ts', import.meta.url), { execArgv: ['--import', 'tsx'], silent: true, env: { ...process.env, PARTY_SIM_TEST_PASSWORD: PASSWORD } });
  let output = '';
  let finished = false;
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', chunk => { output += String(chunk); });
  child.on('error', error => { output += error.message; });
  const exited = new Promise<number | null>(resolve => child.once('close', code => { finished = true; resolve(code); }));
  let shutdown: Promise<number | null> | undefined;
  const stop = () => shutdown ??= (async () => {
    if (!finished) {
      if (child.connected) child.send({ type: 'close' }, error => { if (error) child.kill('SIGTERM'); });
      else child.kill('SIGTERM');
    }
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { return await exited; } finally { clearTimeout(force); }
  })();
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const finish = (error?: Error, url?: string) => {
        clearTimeout(timer);
        child.off('message', ready); child.off('error', failed); child.off('exit', earlyExit);
        if (error) reject(error); else resolve(url!);
      };
      const ready = (message: unknown) => {
        if (message && typeof message === 'object' && 'url' in message && typeof message.url === 'string') finish(undefined, message.url);
      };
      const failed = (error: Error) => finish(error);
      const earlyExit = () => finish(new Error(`Isolated server exited before listening: ${output}`));
      const timer = setTimeout(() => finish(new Error(`Isolated server startup timed out: ${output}`)), 15_000);
      child.on('message', ready); child.once('error', failed); child.once('exit', earlyExit);
    });
    return {
      url,
      async close() {
        const code = await stop();
        if (code !== 0) throw new Error(`Isolated server exited with code ${code}: ${output}`);
      },
    };
  } catch (error) { await stop(); throw error; }
}

export async function createRoom(url: string, settings: unknown = {}) {
  const { hostToken } = await requestJson<HostLoginResponse>(`${url}/api/host/login`, { method: 'POST', body: { password: PASSWORD } });
  const { roomCode } = await requestJson<CreateRoomResponse>(`${url}/api/rooms`, { method: 'POST', token: hostToken, body: { settings } });
  const host = new ProtocolSession(url, { role: 'host', roomCode, hostToken });
  host.start(); await host.waitFor(() => true);
  return { hostToken, roomCode, host };
}

export async function command(host: ProtocolSession<'host'>, input: HostInput): Promise<void> {
  const ack = await host.send(input);
  if (!ack.ok) throw new Error(`${input.type}: ${ack.error.code} ${ack.error.message}`);
}
export async function human(url: string, roomCode: string, name = 'Human captain') {
  const identity = await requestJson<{ playerId: string; playerToken: string }>(`${url}/api/rooms/${roomCode}/players`, { method: 'POST', body: { name, deviceId: randomUUID() } });
  const session = new ProtocolSession(url, { role: 'player', roomCode, playerToken: identity.playerToken });
  session.start(); await session.waitFor(() => true);
  return { ...identity, session };
}
