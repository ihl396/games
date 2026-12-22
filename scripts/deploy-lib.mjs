import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer, isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadEnvironment() {
  process.chdir(root);
  if (existsSync('.env')) process.loadEnvFile('.env');
}

/** @param {string} command @param {string[]} args @param {import('node:child_process').SpawnSyncOptions} options */
export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status ?? result.signal}).`);
  return result;
}

/** @param {string} directory @param {string[]} paths */
function hashFiles(directory, paths) {
  const hash = createHash('sha256');
  /** @param {string} relative */
  function visit(relative) {
    const absolute = path.join(directory, relative);
    hash.update(relative).update('\0');
    if (!existsSync(absolute)) { hash.update('missing\0'); return; }
    if (statSync(absolute).isDirectory()) {
      for (const name of readdirSync(absolute).sort()) visit(path.join(relative, name));
    } else hash.update(readFileSync(absolute)).update('\0');
  }
  for (const relative of paths) visit(relative);
  return hash.digest('hex');
}

export function dependencyFingerprint(directory = root) {
  return [process.platform, process.arch, process.versions.modules,
    hashFiles(directory, ['package.json', 'package-lock.json'])].join(':');
}

export function sourceFingerprint(directory = root) {
  const config = readdirSync(directory).filter(name => /^(?:.*config\.[cm]?[jt]s|tsconfig.*\.json|\.env(?:\..*)?)$/.test(name)).sort();
  return hashFiles(directory, ['package.json', 'package-lock.json', 'index.html', 'client', 'server', 'shared', 'simulator', 'public', ...config]);
}

/** @param {string} filename */
function readStamp(filename) {
  try { return JSON.parse(readFileSync(filename, 'utf8')); }
  catch { return null; }
}

export function ensureDependencies(check = false) {
  const fingerprint = dependencyFingerprint();
  const stamp = path.join(root, 'node_modules/.party-dependencies.json');
  const previous = readStamp(stamp);
  const probe = () => spawnSync(process.execPath, ['--input-type=module', '-e',
    "import Database from 'better-sqlite3'; import 'vite'; import 'esbuild'; import 'tsx'; const db = new Database(':memory:'); db.close();"],
  { cwd: root, stdio: 'pipe' }).status === 0;
  const installed = () => spawnSync('npm', ['ls', '--include=dev', '--depth=0'], { cwd: root, stdio: 'pipe' }).status === 0 && probe();
  let ready = previous === fingerprint && installed();
  // Accept a complete manual npm ci too; npm ls is local and never contacts a registry.
  if (!previous && existsSync(path.join(root, 'node_modules/.package-lock.json'))) {
    ready = statSync(path.join(root, 'node_modules/.package-lock.json')).mtimeMs >= statSync(path.join(root, 'package-lock.json')).mtimeMs
      && installed();
  }
  if (!ready) {
    if (check) throw new Error('Dependencies are missing or stale. Run scripts/start-party.sh first (internet is needed for the initial npm ci).');
    console.log('Installing locked dependencies (internet is needed on first setup)...');
    run('npm', ['ci', '--include=dev', '--no-audit', '--no-fund']);
    if (!probe()) throw new Error('Dependencies could not load. Check Node 22 and the better-sqlite3 native installation.');
  }
  if (!check) writeFileSync(stamp, JSON.stringify(fingerprint));
}

export function buildIsCurrent(directory = root) {
  const stamp = readStamp(path.join(directory, 'dist/.party-build.json'));
  return existsSync(path.join(directory, 'dist/client/index.html'))
    && existsSync(path.join(directory, 'dist/server/index.js'))
    && stamp?.source === sourceFingerprint(directory)
    && stamp?.dependencies === dependencyFingerprint(directory)
    && stamp?.output === hashFiles(directory, ['dist/client', 'dist/server']);
}

export function ensureBuild(check = false) {
  if (buildIsCurrent()) return;
  if (check) throw new Error('Build is missing or stale. Run scripts/start-party.sh to build it before the party.');
  console.log('Building the client and server...');
  run('npm', ['run', 'build'], { env: { ...process.env, NODE_ENV: 'production' } });
  mkdirSync(path.join(root, 'dist'), { recursive: true });
  writeFileSync(path.join(root, 'dist/.party-build.json'), JSON.stringify({
    source: sourceFingerprint(), dependencies: dependencyFingerprint(), output: hashFiles(root, ['dist/client', 'dist/server']),
  }));
}

export function lanAddresses(interfaces = networkInterfaces()) {
  const entries = Object.entries(interfaces).flatMap(([name, addresses]) => (addresses ?? [])
    .filter(address => address.family === 'IPv4' && !address.internal && isIPv4(address.address)
      && !/^(?:127\.|169\.254\.|0\.)/.test(address.address))
    .map(address => ({ name, address: address.address })));
  // Wi-Fi/Ethernet precede VPNs and VM bridges. All candidates are still printed.
  /** @param {string} name */
  const priority = name => /^(en\d|eth\d|wl|enp|ens)/.test(name) ? 0 : /^(utun|tun|tap|docker|br-|veth|vmnet|bridge)/.test(name) ? 2 : 1;
  entries.sort((a, b) => priority(a.name) - priority(b.name));
  return [...new Set(entries.map(entry => entry.address))];
}

export function configuration(env = process.env, addresses = lanAddresses()) {
  const portText = env.PORT || '3000';
  if (!/^\d+$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) throw new Error('PORT must be an integer from 1 to 65535.');
  const port = Number(portText);
  let publicUrl = env.PUBLIC_URL || '';
  if (publicUrl) {
    let url;
    try { url = new URL(publicUrl); } catch { throw new Error('PUBLIC_URL must be an http:// or https:// base URL.'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new Error('PUBLIC_URL must be an http:// or https:// origin, without a path, credentials, query or fragment.');
    }
    if (/^(?:localhost|.*\.localhost|\[::1\]|127\..*|0\.0\.0\.0)$/i.test(url.hostname)) {
      if (!addresses.length) throw new Error('PUBLIC_URL cannot be localhost or a wildcard address. Connect to Wi-Fi and use the laptop LAN address.');
      console.warn('Ignoring loopback PUBLIC_URL; using the laptop LAN address for guest links.');
      publicUrl = '';
    } else publicUrl = url.origin;
  }
  const lanUrls = addresses.map(address => `http://${address}:${port}`);
  return { port, dataDir: path.resolve(root, env.DATA_DIR || './data'), lanUrls, publicUrl: publicUrl || lanUrls[0] || '' };
}

/** @param {number} port */
export async function assertPortFree(port) {
  const server = createServer();
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: '0.0.0.0', port, exclusive: true }, () => resolve(undefined));
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE') throw new Error(`Port ${port} is already in use. Stop the other server or run PORT=<free-port> scripts/start-party.sh. Nothing was started.`);
    throw new Error(`Cannot bind LAN port ${port}: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}

export const networkAdvice = 'Keep the laptop and phones on the same home Wi-Fi. If joining fails: check Wi-Fi is on, avoid a guest network with client isolation, allow Node (or Docker Desktop) through the macOS firewall prompt, and disconnect VPNs. Keep the laptop awake.';

/** @param {ReturnType<typeof configuration>} config */
export async function startServer(config) {
  // Recheck after the build. A competing process can still win the bind race; readiness below handles it.
  await assertPortFree(config.port);
  const child = spawn(process.execPath, ['dist/server/index.js'], {
    cwd: root, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production', HOST: '0.0.0.0', PORT: String(config.port), DATA_DIR: config.dataDir, PUBLIC_URL: config.publicUrl },
  });
  let ended = false;
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => { ended = true; resolve({ code, signal }); });
  });
  /** @param {NodeJS.Signals} signal */
  const stop = signal => { if (!ended) child.kill(signal); };
  const onInt = () => stop('SIGINT');
  const onTerm = () => stop('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  try {
    let ready = false;
    for (let attempt = 0; attempt < 150 && !ended; attempt++) {
      try {
        const response = await fetch(`http://127.0.0.1:${config.port}/api/health`, { signal: AbortSignal.timeout(500) });
        ready = response.ok && (await response.json()).ok === true;
      } catch { /* Startup can take a moment to bind. */ }
      if (ready) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    // Let a child that lost the bind race report its exit before claiming readiness.
    await new Promise(resolve => setTimeout(resolve, 100));
    if (!ready || ended) throw new Error('Server did not become ready; see its error above.');
    const Database = (await import('better-sqlite3')).default;
    const db = new Database(path.join(config.dataDir, 'game.sqlite'), { readonly: true, fileMustExist: true });
    let password;
    try { password = process.env.HOST_PASSWORD || db.prepare('SELECT value FROM config WHERE key = ?').pluck().get('hostPassword'); }
    finally { db.close(); }
    console.log(`\n============================================================\n                 CHRISTMAS PRICE PARTY\n============================================================\n\nHOST CONSOLE\n  http://localhost:${config.port}/host\n\nTV DISPLAY\n  Create a room in the host console, then open\n  http://localhost:${config.port}/display/<ROOMCODE>\n  on the laptop's TV screen. Enable sound and enter fullscreen.\n\nGUEST JOIN ADDRESS\n  ${config.lanUrls[0] || 'UNAVAILABLE: connect the laptop to home Wi-Fi, then restart.'}\n  Guests enter the room code here, or scan the QR on the TV.\n${config.lanUrls.length > 1 ? `  Other LAN addresses: ${config.lanUrls.slice(1).join(', ')}\n` : ''}${config.publicUrl ? `  QR/public base URL: ${config.publicUrl}\n` : ''}\nHOST PASSWORD\n  ${password || 'See the Host password line printed by the server above.'}\n\nDATA DIRECTORY\n  ${config.dataDir}\n\n${networkAdvice}\n\nLeave this terminal open. Press Ctrl-C to stop.\n============================================================\n`);
    const result = await exit;
    if (result.code !== 0 && !result.signal) throw new Error(`Server exited with code ${result.code}.`);
  } finally {
    stop('SIGTERM');
    const killTimer = setTimeout(() => stop('SIGKILL'), 5000);
    await exit;
    clearTimeout(killTimer);
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
  }
}
