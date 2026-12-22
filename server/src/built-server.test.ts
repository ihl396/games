import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { build as buildServer } from 'esbuild';
import { build as buildClient } from 'vite';
import { expect, it } from 'vitest';
import type { QuestionBank } from '../../shared/src/index';
import { GameHarness, present, teams } from './integration/harness';

function assertNoBankData(text: string, file: string, bank: QuestionBank) {
  // Match serialized bank data, including minified keys, rather than a download filename.
  expect(text, `${file}: bank structure`).not.toMatch(/\bschemaVersion["']?\s*[:=]\s*1\s*[,;]\s*(?:const\s+)?["']?generatedOn["']?\s*[:=]\s*["']\d{4}-\d{2}-\d{2}["']\s*[,;]\s*(?:const\s+)?["']?products["']?\s*[:=]\s*\[/);
  for (const product of bank.products) {
    for (const field of ['name', 'id', 'sourceUrl'] as const) expect(text, `${file}: ${product.id}: ${field}`).not.toContain(product[field]);
    // Bare integers like 1000 are also clocks and CSS values. Check price-bearing fields and currency literals.
    const cents = product.priceCents;
    expect(text, `${file}: secret price field`).not.toMatch(new RegExp(`(?:priceCents|actualTotalCents|unitPriceCents)["']?\\s*[:=]\\s*${cents}(?![\\d.])`));
    expect(text, `${file}: currency literal`).not.toContain(`$${(cents / 100).toFixed(2)}`);
  }
}

it('builds independently, excludes bank data from every client chunk and shuts down the production process without open handles', async () => {
  const fixture = new GameHarness();
  const inputs = new Set<string>();
  try {
    // A plain Vitest invocation has no dist prerequisite. Build the real entry points into this test's own directory.
    await buildClient({ configFile: path.resolve('vite.config.ts'), root: process.cwd(), logLevel: 'silent',
      build: { outDir: fixture.config.clientDistDir, emptyOutDir: true },
      plugins: [{ name: 'integration-record-bundle-inputs', generateBundle(_options, bundle) {
        for (const output of Object.values(bundle)) if (output.type === 'chunk') for (const id of output.moduleIds) inputs.add(id);
      } }],
    });
    const entry = path.join(fixture.root, 'dist', 'server', 'index.js');
    await buildServer({ entryPoints: ['server/src/index.ts'], bundle: true, platform: 'node', target: 'node22', format: 'esm', packages: 'external', outfile: entry, logLevel: 'silent' });
    symlinkSync(path.resolve('node_modules'), path.join(fixture.root, 'node_modules'), 'dir');
    const bank = JSON.parse(readFileSync('content/bank.json', 'utf8')) as QuestionBank;
    const assets = readdirSync(fixture.config.clientDistDir, { recursive: true }).filter((file): file is string => typeof file === 'string' && /\.(?:js|css|html|json|map)$/.test(file));
    expect(assets.some(file => file.endsWith('.js'))).toBe(true);
    for (const file of assets) {
      const text = readFileSync(path.join(fixture.config.clientDistDir, file), 'utf8');
      assertNoBankData(text, file, bank);
    }
    const chunk = assets.find(file => file.endsWith('.js'))!;
    const chunkText = readFileSync(path.join(fixture.config.clientDistDir, chunk), 'utf8');
    assertNoBankData(`${chunkText}\nconst downloadName = "bank.json";`, chunk, bank);
    const product = bank.products[0]!;
    for (const field of ['name', 'id', 'sourceUrl'] as const) {
      const contaminated = `${chunkText}\nconst leakedData = ${JSON.stringify(product[field])};`;
      expect(() => assertNoBankData(contaminated, chunk, bank)).toThrow(`${chunk}: ${product.id}: ${field}`);
    }
    const bankStructure = JSON.stringify({ schemaVersion: bank.schemaVersion, generatedOn: bank.generatedOn, products: [], questions: [], lineup: bank.lineup });
    expect(() => assertNoBankData(`${chunkText}\nconst leakedBank = ${bankStructure};`, chunk, bank)).toThrow(`${chunk}: bank structure`);
    for (const input of inputs) {
      expect(input).not.toContain(path.resolve('content'));
      expect(input).not.toContain(path.resolve('server'));
      expect(input).not.toContain(path.resolve('shared/src/testing'));
    }
    const child = spawn(process.execPath, [entry], {
      cwd: fixture.root,
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1', HOST_PASSWORD: fixture.config.hostPassword!, DATA_DIR: fixture.config.dataDir, PUBLIC_URL: 'http://party.example:3000' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    try {
      const port = await new Promise<number>((resolve, reject) => {
        let output = '';
        const timeout = setTimeout(() => reject(new Error(`Built server startup timed out: ${stderr}`)), 5000);
        child.once('error', error => { clearTimeout(timeout); reject(error); });
        child.once('exit', () => { clearTimeout(timeout); reject(new Error(`Built server exited before listening: ${stderr}`)); });
        child.stdout.on('data', chunk => {
          output += String(chunk);
          const match = output.match(/listening on 127\.0\.0\.1:(\d+)/);
          if (match) { clearTimeout(timeout); resolve(Number(match[1])); }
        });
      });
      expect(port).toBeGreaterThan(0);
      fixture.baseUrl = `http://127.0.0.1:${port}`;
      expect(await fixture.json('GET', '/api/health')).toMatchObject({ ok: true });
      for (const route of ['/', '/host', '/play/ABC234', '/display/ABC234']) {
        const page = await fixture.response('GET', route);
        expect(page.response.status).toBe(200);
        expect(page.text).toContain('<div id="root"></div>');
        const asset = page.text.match(/src="([^"]+\.js)"/)?.[1];
        expect(asset).toBeDefined();
        expect((await fixture.response('GET', asset!)).response.status).toBe(200);
      }
      const { hostToken } = await fixture.json<{ hostToken: string }>('POST', '/api/host/login', { password: fixture.config.hostPassword });
      const room = await fixture.json<{ roomCode: string }>('POST', '/api/rooms', {
        settings: { timersSeconds: { single: 3, cart: 3, higherLower: 3, showcase: 3, tiebreaker: 3 } },
      }, hostToken, 201);
      fixture.roomCode = room.roomCode;
      fixture.hostToken = hostToken;
      fixture.host = await fixture.connect({ role: 'host', roomCode: room.roomCode, hostToken });
      expect(fixture.host.view.lineup.rounds).toHaveLength(4);
      await teams(fixture);
      await fixture.command({ type: 'game.start' });
      await fixture.command({ type: 'round.begin' });
      await present(fixture);
    } finally {
      child.kill('SIGTERM');
      let forced = false;
      const force = setTimeout(() => { forced = true; child.kill('SIGKILL'); }, 3000);
      const exit = await exited;
      clearTimeout(force);
      expect(forced, `Shutdown leaked handles: ${stderr}`).toBe(false);
      expect(exit, stderr).toEqual({ code: 0, signal: null });
    }
  } finally { await fixture.close(); }
}, 30000);
