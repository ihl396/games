import { test, expect, type Page } from '@playwright/test';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { auditLayout } from './layout-audit';
import { judge, measureScene, rank, type Scene } from './ui-judge';

const host = { surface: 'host', width: 1440, height: 900 } as const;
const phone = { surface: 'player', width: 390, height: 844 } as const;
const tv = { surface: 'display', width: 1600, height: 900 } as const;
const scenes: Scene[] = [
  { ...host, id: 'questions', title: 'Questions', state: 'Question editor with bank and Costco Same-Day re-checks', focus: '.question-open' },
  { ...host, id: 'questions-mobile', title: 'Questions', state: 'Question editor with bank and Costco Same-Day re-checks', width: 390, height: 844, focus: '.question-open' },
  { ...host, id: 'question-details', title: 'Showcase details', state: 'Question editor · edited room lineup export', focus: '.question-details summary' },
  { ...host, id: 'settings', title: 'Settings', state: 'Settings', focus: '#musicVolume' },
  { ...host, id: 'settings-mobile', title: 'Settings', state: 'Settings', width: 390, height: 844, focus: '#effectsVolume' },
  { ...host, id: 'mix', title: 'Live mixer', state: 'Settings locked during play', focus: '#announcerVolume' },
  { ...host, id: 'host-bid', title: 'Bidding', state: 'single · bidding', focus: '.host-next-button' },
  { ...host, id: 'host-lobby', title: 'Lobby', state: 'Lobby pre-flight ready to start', focus: '.host-next-button' },
  { ...host, id: 'host-signin', title: 'Sign in', state: 'Signed out', focus: 'input[type=password]' },
  { ...phone, id: 'join', title: 'Room code', surface: 'join', state: 'Enter room code', focus: 'input' },
  { ...phone, id: 'phone-teams', title: 'Teams', state: 'Choose a team / some full', focus: '.player-team-choice' },
  { ...phone, id: 'phone-lobby', title: 'Lobby', state: 'Lobby / captain', focus: '.player-team' },
  { ...phone, id: 'phone-bid', title: 'Place a bid', state: 'single / bidding / captain / before lock', focus: 'button[type=submit]' },
  { ...phone, id: 'phone-locked', title: 'Bid locked', state: 'single / bidding / captain / locked', focus: '[role=timer]' },
  { ...phone, id: 'phone-choice', title: 'Higher or lower', state: 'higher_lower / bidding / captain / before lock', focus: 'button[type=submit]' },
  { ...phone, id: 'phone-cart', title: 'Cart total', state: 'cart / price_reveal / captain', focus: '.show-price' },
  { ...phone, id: 'phone-reconnect', title: 'Reconnecting', state: 'Reconnecting / retained screen', focus: '.show-connection' },
  { ...phone, id: 'phone-short', title: 'Reconnecting', state: 'Reconnecting / retained screen', height: 664, focus: '.show-connection' },
  { ...phone, id: 'phone-ended', title: 'Final standings', state: 'Ended / winner', height: 664, focus: '.player-wrap' },
  { ...tv, id: 'tv-lobby', title: 'Lobby', state: 'sound / needs a tap', focus: '.tv-room-code' },
  { ...tv, id: 'tv-bid', title: 'Bidding', state: 'single / bidding', focus: '[role=timer]' },
  { ...tv, id: 'tv-cart', title: 'Cart total', state: 'cart / price_reveal', focus: '.tv-price-payoff' },
  { ...tv, id: 'tv-results', title: 'Results', state: 'single / results', focus: '.tv-bid-podiums' },
  { ...tv, id: 'tv-winner', title: 'Winner', state: 'final / first', focus: '[role=main] h1' },
];

async function render(page: Page, scene: Scene) {
  await page.setViewportSize({ width: scene.width, height: scene.height });
  await page.evaluate(({ surface, state }) => window.catalogueHarness.render(surface, state), scene);
  if (scene.id === 'question-details') {
    await page.getByRole('button', { name: 'Showcase', exact: true }).click();
    await page.getByRole('button', { name: /^Details for / }).click();
    await page.mouse.move(0, 0);
  }
  if (scene.id === 'mix') {
    await page.getByRole('slider', { name: 'Music volume' }).fill('25');
    await page.getByRole('slider', { name: 'Effects volume' }).fill('60');
    await page.getByLabel('Sound effects').click();
    await page.mouse.move(0, 0);
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto(process.env.E2E_CATALOGUE_URL!);
  await page.waitForFunction(() => !!window.catalogueHarness);
});

test('visual snapshots of the host, phone, join and TV', async ({ page }) => {
  for (const scene of scenes) await test.step(scene.id, async () => {
    await render(page, scene);
    await expect.soft(page).toHaveScreenshot(scene.id + '.png', {
      animations: 'disabled', caret: 'hide', maxDiffPixelRatio: .0005, timeout: 3500,
    });
  });
});

test('judge and rank the game screens', async ({ page }, info) => {
  const folder = 'playtest-review/ui';
  mkdirSync(folder, { recursive: true });
  // Only synthetic fixture captures ship. The rest of the review folder is private.
  cpSync('e2e/snapshots/before', folder + '/before', { recursive: true });
  const manifest = folder + '/before/states.json';
  const before: Record<string, Pick<Scene, 'state' | 'width' | 'height'> & { words: number }> = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : {};
  const results: ReturnType<typeof judge>[] = [];
  for (const scene of scenes) await test.step(scene.id, async () => {
    await render(page, scene);
    const metrics = await page.evaluate(measureScene, scene);
    if (scene.surface === 'display') {
      const content = await page.getByRole('main').boundingBox();
      const controls = await page.locator('.tv-controls').boundingBox();
      if (content && controls) expect.soft(controls.y, 'TV controls must clear the game board').toBeGreaterThanOrEqual(content.y + content.height);
    }
    await page.screenshot({ path: folder + '/' + scene.id + '.png', animations: 'disabled' });
    const issues = await page.evaluate(auditLayout);
    const result = judge(scene, metrics, issues);
    results.push(result);
    expect.soft(issues, scene.id).toEqual([]);
    expect.soft(metrics.unnamed, scene.id).toEqual([]);
    expect.soft(metrics.taskInView, `${scene.id} needs ${scene.focus} in view`).toBe(true);
  });
  const ranked = rank(results).map(screen => {
    const old = before[screen.id];
    return old && old.state === screen.state && old.width === screen.width && old.height === screen.height
      && existsSync(folder + '/before/' + screen.id + '.png') ? { ...screen, beforeWords: old.words } : screen;
  });
  const template = readFileSync('e2e/judge-report.html', 'utf8')
    .replace('<!--PLAYTEST-->', existsSync('playtest-review/index.html') ? '<a href="../index.html?sound=3">Playtest ↗</a>' : '');
  writeFileSync(folder + '/index.html', template.replace('/*REPORT*/[]', () => JSON.stringify(ranked).replaceAll('<', '\\u003c')));
  writeFileSync(folder + '/scores.json', JSON.stringify(ranked, null, 2) + '\n');
  await info.attach('UI rankings', { path: folder + '/scores.json', contentType: 'application/json' });
  console.table(ranked.map(({ id, rank, words, score, findings }) => ({ rank, id, score, words, review: findings.map(f => f.category).join(', ') })));
});

test('judge flags a broken screen and assigns equal scores the same rank', async ({ page }) => {
  const scene = scenes.find(entry => entry.id === 'join')!;
  await render(page, scene);
  const good = judge(scene, await page.evaluate(measureScene, scene), []);
  await page.setContent('<div style="width:200vw"><span style="font-size:10px">Tiny type</span></div><button></button>');
  const bad = judge(scene, await page.evaluate(measureScene, scene), await page.evaluate(auditLayout));
  expect(bad.findings.map(f => f.category)).toEqual(expect.arrayContaining(['Layout', 'Readability', 'Controls', 'Focus']));
  expect(rank([bad, good, { ...good, id: 'second' }]).map(item => item.rank)).toEqual([1, 1, 3]);
});
