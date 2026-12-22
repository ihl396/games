import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import { test, expect } from '@playwright/test';
import type { QuestionBank } from '../shared/src';
import { auditLayout } from './layout-audit';
import { decodeModuleMatrix } from './qr';
import { Traffic } from './traffic';

test('traffic capture retains every real font response across a browser reload', async ({ page }) => {
  const traffic = await Traffic.attach(page, 'player');
  const firstFont = page.waitForResponse(response => response.headers()['content-type']?.startsWith('font/') === true);
  await page.goto(`${process.env.E2E_BASE_URL}/`);
  await expect(page.getByLabel('Room code', { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const response = await firstFont;
  expect(response.headers()['cache-control'], 'Regression fixture must exercise an immutable, cacheable production font').toContain('immutable');
  await traffic.flush();
  expect(traffic.failures, 'Initial navigation must capture every response body').toEqual([]);
  const source = `200 ${response.url()}`;
  const initial = traffic.entries.filter(entry => entry.source === source);
  expect(initial, 'Initial font response must be recorded').toHaveLength(1);
  expect(initial[0]!.text.length, 'Captured font bytes must be nonempty').toBeGreaterThan(0);
  const originalBytes = initial[0]!.text;
  const beforeReload = traffic.mark();
  await page.reload();
  await expect(page.getByLabel('Room code', { exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await traffic.flush();
  expect(traffic.failures, 'Reload must capture cached-font responses without dropping bodies or suppressing errors').toEqual([]);
  const reloaded = traffic.entries.slice(beforeReload).filter(entry => entry.source === source);
  expect(reloaded, 'Reload must record a new response for the same font URL').toHaveLength(1);
  expect(reloaded[0]!.text, 'The real font bytes must be retained after reload').toBe(originalBytes);
});

test('layout detector catches each defect and accepts genuinely scrollable content', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent(`<style>body{margin:0;font:16px/24px sans-serif}.a,.b{position:absolute;top:20px;left:20px}.clip{position:absolute;top:100px;width:30px;overflow:hidden;white-space:nowrap}.outside{position:fixed;top:900px;left:20px}.wide{position:absolute;top:200px;width:500px}.scroll{position:absolute;top:300px;width:200px;height:80px;overflow:auto}.deep{margin-top:160px}</style><p class="a">Overlapping first</p><p class="b">Overlapping second</p><div class="clip">Clipped sentence</div><p class="outside">Unreachable text</p><div class="wide">Wide content</div><div class="scroll"><p>Scroll start</p><p class="deep">Scroll end</p></div>`);
  const issues = await page.evaluate(auditLayout);
  expect(new Set(issues.map(issue => issue.kind)), `Detector must identify all four classes; actual ${JSON.stringify(issues)}`).toEqual(new Set(['offscreen', 'clipped', 'overlap', 'horizontal-overflow']));
  expect(issues.filter(issue => issue.text.startsWith('Scroll')), 'Scrollable text must not be mislabeled as clipped/offscreen').toEqual([]);
  await page.setContent('<style>body{margin:0;font:16px/24px sans-serif}main{height:100px;overflow:auto}p{margin:10px}</style><main><p>First readable line</p><p style="margin-top:300px">Last readable line</p></main>');
  expect(await page.evaluate(auditLayout), 'Clean scrolling layout must pass').toEqual([]);
});

test('layout detector distinguishes overlapping font boxes from overlapping letters', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setContent('<style>body{margin:0}p{margin:0;font:100px/80px Arial,sans-serif}</style><p>HHHH</p><p>HHHH</p>');
  expect(await page.evaluate(() => {
    const ranges = [...document.querySelectorAll('p')].map(p => { const range = document.createRange(); range.selectNodeContents(p); return range.getBoundingClientRect(); });
    return ranges[0]!.bottom > ranges[1]!.top;
  }), 'Regression fixture must have overlapping font boxes').toBe(true);
  expect(await page.evaluate(auditLayout), 'Non-overlapping painted capitals must pass despite the font boxes').toEqual([]);
  await page.addStyleTag({ content: 'p{line-height:40px}' });
  expect((await page.evaluate(auditLayout)).some(issue => issue.kind === 'overlap'), 'The same letters must fail when their painted glyphs actually intersect').toBe(true);
});

test('layout detector excludes closed details content but audits it when opened', async ({ page }) => {
  await page.setContent('<style>body{margin:0;font:16px/24px Arial,sans-serif}div{position:fixed;left:-100px;top:0;white-space:nowrap}</style><details><summary>Visible summary</summary><div>Hidden overflowing content</div></details>');
  expect(await page.evaluate(auditLayout), 'A closed disclosure must audit its summary, not its concealed content').toEqual([]);
  await page.getByText('Visible summary', { exact: true }).click();
  expect((await page.evaluate(auditLayout)).some(issue => issue.kind === 'offscreen' && issue.text === 'Hidden overflowing content'), 'Opening the same disclosure must expose its real overflow defect').toBe(true);
});

test('QR decoder reads modules across masks, versions and mixed segment modes', async () => {
  for (const version of [1, 2, 3, 4, 5]) for (const maskPattern of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
    const value = version === 1 ? 'ABC234567890' : version === 2 ? 'http://x.test/ABC234' : `http://127.0.0.1:32123/play/ABC234${version > 3 ? '?test=12345678901234567890' : ''}`;
    const qr = QRCode.create(value, { version, maskPattern, errorCorrectionLevel: 'M' });
    const modules = Array.from({ length: qr.modules.size }, (_, row) => Array.from({ length: qr.modules.size }, (_, col) => qr.modules.get(row, col)));
    expect(decodeModuleMatrix(modules), `QR version=${version}, mask=${maskPattern}: expected actual decoded payload`).toBe(value);
  }
});

test('production client excludes bank answers and the test-only catalogue entry point', async () => {
  const bank = JSON.parse(await readFile('content/bank.json', 'utf8')) as QuestionBank;
  const files = (await readdir('dist/client', { recursive: true })).filter(file => /\.(?:js|html|css|json|map)$/.test(file));
  expect(files.some(file => file.endsWith('.js')), 'Production build must contain executable client chunks').toBe(true);
  for (const file of files) {
    const source = await readFile(path.join('dist/client', file), 'utf8');
    expect(source, `${file}: e2e/catalogue code must never enter the production bundle`).not.toMatch(/catalogueHarness|Test-only screen catalogue|Winter Workshop|Keepsake ornament/);
    for (const product of bank.products) {
      expect(source, `${file}: secret product ${product.id} must come from runtime views, never bundled bank data`).not.toContain(product.sourceUrl);
      expect(source, `${file}: baked-in answer for ${product.id}`).not.toMatch(new RegExp(`(?:priceCents|actualTotalCents|unitPriceCents)["']?\\s*[:=]\\s*${product.priceCents}(?!\\d)`));
      expect(source, `${file}: baked-in currency for ${product.id}`).not.toContain(`$${(product.priceCents / 100).toFixed(2)}`);
    }
  }
});
