import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import Database from 'better-sqlite3';
import { assertPortFree, buildIsCurrent, configuration, lanAddresses, root, sourceFingerprint } from './deploy-lib.mjs';
import { backupData } from './backup-party.mjs';

const temporary = process.env.PARTY_TEST_TMP;
if (!temporary) throw new Error('Run through bash scripts/test-deploy.sh so all data is temporary.');
const scratch = (name: string) => mkdtempSync(path.join(temporary, `${name}-`));
const environment = (dataDir: string, port: number) => ({ ...process.env, DATA_DIR: dataDir, PORT: String(port), PUBLIC_URL: '', HOST_PASSWORD: '', NODE_ENV: 'production' });

async function freePort() {
  const socket = createServer();
  socket.listen(0, '0.0.0.0');
  await once(socket, 'listening');
  const address = socket.address();
  assert(address && typeof address === 'object');
  const port = address.port;
  await new Promise<void>(resolve => socket.close(() => resolve()));
  return port;
}

async function until(check: () => Promise<boolean> | boolean, message: () => string, timeout = 90_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(message());
}

test('LAN detection favors Wi-Fi, handles multiple interfaces, and never advertises loopback', () => {
  const address = (value: string, internal = false) => ({ address: value, internal, family: 'IPv4' as const, netmask: '255.255.255.0', mac: '00:00:00:00:00:00', cidr: `${value}/24` });
  const addresses = lanAddresses({ utun0: [address('10.4.0.2')], lo0: [address('127.0.0.1', true)], en0: [address('192.168.2.10')], en1: [address('169.254.2.3')] });
  assert.deepEqual(addresses, ['192.168.2.10', '10.4.0.2']);
  assert.equal(configuration({ PUBLIC_URL: 'http://localhost:3000' }, addresses).publicUrl, 'http://192.168.2.10:3000');
  assert.deepEqual(lanAddresses({ lo0: [address('127.0.0.1', true)] }), []);
  assert.equal(configuration({}, []).publicUrl, '');
  assert.throws(() => configuration({ PUBLIC_URL: 'http://127.0.0.1:3000' }, []), /cannot be localhost/);
  assert.throws(() => configuration({ PORT: '0' }, addresses), /PORT must/);
  assert.throws(() => configuration({ PUBLIC_URL: 'https://example.com/play/ABC234' }, addresses), /without a path/);
});

test('occupied port is refused before a data directory is initialized', async () => {
  const socket = createServer();
  socket.listen(0, '0.0.0.0');
  await once(socket, 'listening');
  try {
    const address = socket.address();
    assert(address && typeof address === 'object');
    await assert.rejects(assertPortFree(address.port), /already in use/);
    const dataDir = path.join(scratch('busy'), 'not-created');
    const result = spawnSync('bash', ['scripts/start-party.sh', '--check'], { cwd: root, env: environment(dataDir, address.port), encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /already in use.*Nothing was started/);
    assert.equal(existsSync(dataDir), false);
  } finally { await new Promise<void>(resolve => socket.close(() => resolve())); }
});

test('source fingerprint catches content changes and deletion without relying on timestamps', () => {
  const directory = scratch('fingerprint');
  mkdirSync(path.join(directory, 'client'));
  const filename = path.join(directory, 'client/example.ts');
  writeFileSync(filename, 'first');
  const before = sourceFingerprint(directory);
  writeFileSync(filename, 'other');
  assert.notEqual(sourceFingerprint(directory), before);
  rmSync(filename);
  assert.notEqual(sourceFingerprint(directory), before);
  assert.equal(buildIsCurrent(directory), false);
});

test('online backup includes uncheckpointed WAL commits, rejects unsafe paths, and cleans failed snapshots', async () => {
  const dataDir = scratch('wal');
  const backups = scratch('snapshots');
  const live = new Database(path.join(dataDir, 'game.sqlite'));
  try {
    live.pragma('journal_mode = WAL');
    live.pragma('wal_autocheckpoint = 0');
    live.exec('CREATE TABLE saved (value TEXT); INSERT INTO saved VALUES (\'committed in WAL\')');
    assert(existsSync(path.join(dataDir, 'game.sqlite-wal')));
    mkdirSync(path.join(dataDir, 'uploads'));
    writeFileSync(path.join(dataDir, 'uploads/image.png'), 'immutable image');
    const completed = await backupData(dataDir, backups);
    const snapshot = new Database(path.join(completed, 'game.sqlite'), { readonly: true });
    try {
      assert.deepEqual(snapshot.prepare('SELECT value FROM saved').get(), { value: 'committed in WAL' });
      assert.equal(snapshot.pragma('quick_check', { simple: true }), 'ok');
    } finally { snapshot.close(); }
    assert.equal(readFileSync(path.join(completed, 'uploads/image.png'), 'utf8'), 'immutable image');
    assert(!existsSync(path.join(completed, 'game.sqlite-wal')));
    await assert.rejects(backupData(dataDir, path.join(dataDir, 'backups')), /outside DATA_DIR/);
    symlinkSync(dataDir, path.join(backups, 'alias'));
    await assert.rejects(backupData(dataDir, path.join(backups, 'alias/nested')), /outside DATA_DIR/);
    symlinkSync(path.join(dataDir, 'game.sqlite'), path.join(dataDir, 'unsafe-link'));
    await assert.rejects(backupData(dataDir, backups), /symlink or special file/);
    assert(readdirSync(backups).every(name => !name.startsWith('.incomplete-')));
    // The source remains writable and the successful backup remains unchanged.
    live.exec('INSERT INTO saved VALUES (\'after backup\')');
  } finally { live.close(); }
});

test('local one-command start builds, prints credentials, backs up a live room, and passes --check', { timeout: 180_000 }, async () => {
  const dataDir = path.join(scratch('local'), 'data');
  const port = await freePort();
  const env = environment(dataDir, port);
  const server = spawn('bash', ['scripts/start-party.sh'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  server.stdout.on('data', chunk => { output += chunk.toString(); });
  server.stderr.on('data', chunk => { output += chunk.toString(); });
  const exited = once(server, 'exit');
  try {
    await until(() => {
      if (server.exitCode !== null) throw new Error(output);
      return output.includes('Leave this terminal open.');
    }, () => `Local start timed out:\n${output}`);
    assert.match(output, /HOST CONSOLE\s+http:\/\/localhost:\d+\/host/);
    assert.match(output, /TV DISPLAY[\s\S]*\/display\/<ROOMCODE>/);
    assert.doesNotMatch(output.match(/GUEST JOIN ADDRESS\n([^\n]+)/)?.[1] ?? '', /localhost|127\.0\.0\.1/);
    const password = /HOST PASSWORD\n {2}(\S+)/.exec(output)?.[1];
    assert(password);
    const base = `http://127.0.0.1:${port}`;
    const response = await fetch(`${base}/api/host/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
    assert.equal(response.status, 200);
    const { hostToken } = await response.json();
    const roomResponse = await fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hostToken}` }, body: '{}' });
    assert.equal(roomResponse.status, 201);
    const { roomCode } = await roomResponse.json();
    const backup = spawnSync('bash', ['scripts/backup-party.sh', scratch('live-backup')], { cwd: root, env, encoding: 'utf8' });
    assert.equal(backup.status, 0, backup.stderr);
    const snapshotDir = backup.stdout.trim().replace(/^BACKUP COMPLETE: /, '');
    const snapshot = new Database(path.join(snapshotDir, 'game.sqlite'), { readonly: true });
    try {
      assert.deepEqual(snapshot.prepare('SELECT room_code FROM rooms').all(), [{ room_code: roomCode }]);
      assert.equal(snapshot.prepare('SELECT value FROM config WHERE key = ?').pluck().get('hostPassword'), password);
    } finally { snapshot.close(); }
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
  } finally {
    server.kill('SIGTERM');
    const timeout = setTimeout(() => server.kill('SIGKILL'), 10_000);
    await exited;
    clearTimeout(timeout);
  }
  assert(buildIsCurrent());
  const check = spawnSync('bash', ['scripts/start-party.sh', '--check'], { cwd: root, env, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(check.stdout, /PREFLIGHT PASS/);
  console.log(check.stdout.trim());
  await assertPortFree(port);
});
