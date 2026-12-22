import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { createServer as createHttpServer, type Server } from 'node:http';
import path from 'node:path';
import { createServer, type ViteDevServer } from 'vite';
import react from '@vitejs/plugin-react';

async function newest(file: string): Promise<number> {
  const info = await stat(file).catch(() => null);
  if (!info) return 0;
  if (!info.isDirectory()) return info.mtimeMs;
  return Math.max(info.mtimeMs, ...await Promise.all((await readdir(file)).map(name => newest(path.join(file, name)))));
}

async function buildIfNeeded() {
  const outputs = await Promise.all(['dist/client/index.html', 'dist/server/index.js'].map(file => stat(file).catch(() => null)));
  const sources = await Promise.all(['client', 'shared', 'server', 'index.html', 'package-lock.json', 'vite.config.ts', 'tailwind.config.ts', 'postcss.config.js'].map(newest));
  if (outputs.every(Boolean) && Math.min(...outputs.map(info => info!.mtimeMs)) >= Math.max(...sources)) return;
  await new Promise<void>((resolve, reject) => {
    const child = spawn('npm', ['run', 'build'], { stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`E2E production build exited ${code}`)));
  });
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>(resolve => {
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    child.once('exit', () => { clearTimeout(force); resolve(); });
    child.kill('SIGTERM');
  });
}

export default async function setup() {
  await buildIfNeeded();
  const directory = await mkdtemp(path.join(tmpdir(), 'price-party-e2e-'));
  let app: ChildProcess | undefined;
  let catalogue: ViteDevServer | undefined;
  let catalogueHttp: Server | undefined;
  const cleanup = async () => {
    if (catalogueHttp?.listening) {
      catalogueHttp.closeAllConnections();
      await new Promise<void>((resolve, reject) => catalogueHttp!.close(error => error ? reject(error) : resolve()));
    }
    await catalogue?.close();
    if (app) await stop(app);
    await rm(directory, { recursive: true, force: true });
  };
  try {
    const password = randomBytes(24).toString('base64url');
    // The production server deliberately replaces loopback join addresses with
    // a detected LAN address. Serve and browse that same address so the QR,
    // Settings form, and guest navigation exercise the real network policy.
    const addressHost = Object.values(networkInterfaces()).flat().find(address => address?.family === 'IPv4' && !address.internal)?.address ?? '127.0.0.1';
    app = spawn(process.execPath, ['dist/server/index.js'], {
      env: { ...process.env, HOST: '0.0.0.0', PORT: '0', DATA_DIR: directory, HOST_PASSWORD: password, PUBLIC_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const child = app;
    let logs = '';
    const baseURL = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`E2E real server did not listen within 20s.\n${logs}`)), 20_000);
      child.on('error', error => { clearTimeout(timeout); reject(error); });
      child.on('exit', code => { clearTimeout(timeout); reject(new Error(`E2E real server exited ${code}.\n${logs}`)); });
      child.stderr?.on('data', chunk => { logs += String(chunk); });
      child.stdout?.on('data', chunk => {
        logs += String(chunk);
        const port = logs.match(/listening on 0\.0\.0\.0:(\d+)/)?.[1];
        if (port) { clearTimeout(timeout); resolve(`http://${addressHost}:${port}`); }
      });
    });
    const health = await fetch(`${baseURL}/api/health`);
    if (!health.ok) throw new Error(`E2E server health ${health.status}: ${await health.text()}`);
    // A separate, loopback-only Vite server serves the test entry point. No import
    // from the production application reaches the catalogues or this page.
    catalogue = await createServer({
      configFile: false, root: process.cwd(), cacheDir: path.join(directory, 'vite-cache'),
      plugins: [react()], logLevel: 'error',
      server: { middlewareMode: true, hmr: false, proxy: { '/media': baseURL } },
    });
    // Vite's standalone listener treats port 0 as its default port. Owning the
    // HTTP listener keeps this page genuinely ephemeral, including in parallel.
    catalogueHttp = createHttpServer(catalogue.middlewares);
    await new Promise<void>((resolve, reject) => {
      catalogueHttp!.once('error', reject);
      catalogueHttp!.listen(0, '127.0.0.1', resolve);
    });
    const address = catalogueHttp.address();
    if (!address || typeof address === 'string') throw new Error('Catalogue server did not bind an ephemeral TCP port');
    process.env.E2E_BASE_URL = baseURL;
    process.env.E2E_CATALOGUE_URL = `http://127.0.0.1:${address.port}/e2e/catalogue/index.html`;
    process.env.E2E_HOST_PASSWORD = password;
    const fixtureResponse = await fetch(process.env.E2E_CATALOGUE_URL);
    if (!fixtureResponse.ok || !(await fixtureResponse.text()).includes('Test-only screen catalogue')) throw new Error(`Catalogue HTML unavailable at ${process.env.E2E_CATALOGUE_URL}`);
    await catalogue.transformRequest('/e2e/catalogue/main.tsx');
    console.log(`E2E real server ${baseURL}; temporary data ${directory}; catalogue port ${address.port}`);
    return cleanup;
  } catch (error) { await cleanup(); throw error; }
}
