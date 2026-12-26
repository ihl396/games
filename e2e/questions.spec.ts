import { test, expect } from '@playwright/test';
import type { HostView, ResolvedLineup } from '../shared/src';
import { auditLayout } from './layout-audit';
import { Traffic } from './traffic';

const ids = (round: { questions: { id: string }[] }) => round.questions.map(q => q.id);
function order(lineup: ResolvedLineup) {
  return [...lineup.rounds.flatMap(ids), ...lineup.backups.map(q => q.id), ...lineup.tiebreakers.map(q => q.id)];
}

test('questions stay compact and a new lineup survives reload without losing products', async ({ page }) => {
  const traffic = await Traffic.attach(page, 'host');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const lineup = () => traffic.latest<HostView>()!.lineup;
  const photos = page.locator('.question-photo');
  await page.goto(process.env.E2E_BASE_URL + '/host');
  await page.getByLabel('Host password').fill(process.env.E2E_HOST_PASSWORD!);
  await button('Sign in').click();
  await button('Create a room').click();
  await button('Questions').click();
  await expect(page.getByText('17 in play · 100 products')).toBeVisible();
  await expect(page.locator('.question-groups select')).toBeHidden();
  const original = lineup();
  expect(original.rounds.map(round => round.questions.length)).toEqual([5, 5, 6, 1]);
  await button('Carts').click();
  await expect(page.locator('.question-row')).toHaveCount(5);
  await button('Shuffle').click();
  await expect.poll(() => ids(lineup().rounds[1])).not.toEqual(ids(original.rounds[1]));
  expect(ids(lineup().rounds[1]).sort()).toEqual(ids(original.rounds[1]).sort());
  await button('Undo').click();
  await expect.poll(() => order(lineup())).toEqual(order(original));
  await button('Singles').click();
  await expect(photos).toHaveCount(5);
  await photos.evaluateAll(images => Promise.all(images.map(img => (img as HTMLImageElement).decode())));
  await expect(page.getByRole('button', { name: /^Details for / })).toHaveCount(5);
  const search = page.getByRole('searchbox');
  await search.fill('bonsai');
  await page.getByRole('button', { name: 'Details for The Cozy Reading Nook' }).click();
  await expect(page.getByText(/LEGO Icons Bonsai/)).toBeVisible();
  await expect(photos).toHaveCount(4);
  await page.locator('summary').first().click();
  await expect(page.getByText(/Verified 2026-12-21/).first()).toBeVisible();
  await photos.evaluateAll(images => Promise.all(images.map(img => (img as HTMLImageElement).decode())));
  await search.fill('');
  await button('Shuffle').click();
  await expect(button('Undo')).toBeVisible();
  expect(ids(lineup().rounds[0])).not.toEqual(ids(original.rounds[0]));
  expect(ids(lineup().rounds[0]).sort()).toEqual(ids(original.rounds[0]).sort());
  expect(lineup().rounds.slice(1)).toEqual(original.rounds.slice(1));
  await button('Undo').click();
  await expect.poll(() => order(lineup())).toEqual(order(original));
  await button('New lineup').click();
  await expect(button('Undo')).toBeVisible();
  const drawn = lineup();
  expect(order(drawn).sort()).toEqual(order(original).sort());
  for (const [i, round] of drawn.rounds.entries()) {
    expect(ids(round).sort()).not.toEqual(ids(original.rounds[i]!).sort());
  }
  expect(drawn.rounds[2].questions.filter(q => q.product.priceCents > q.proposedPriceCents)).toHaveLength(3);
  await page.reload();
  await button('Questions').click();
  await expect(page.getByText(drawn.rounds[0].questions[0]!.product.name, { exact: true })).toBeVisible();
  await button('Showcase').click();
  await expect(page.getByText(drawn.rounds[3].questions[0]!.title, { exact: true })).toBeVisible();
  await button('Draw').click();
  await expect.poll(() => ids(lineup().rounds[3])).not.toEqual(ids(drawn.rounds[3]));
  await expect(page.getByText(lineup().rounds[3].questions[0]!.title, { exact: true })).toBeVisible();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const group = page.getByLabel('Question group', { exact: true });
    await group.selectOption('backups');
    await expect(page.locator('.question-row')).toHaveCount(28);
    await page.getByRole('button', { name: /^Details for / }).first().click();
    expect(await page.evaluate(auditLayout)).toEqual([]);
    await group.selectOption('round1');
    await button('Bank').click();
    await page.getByRole('button', { name: /^Details for / }).first().click();
    expect(await page.evaluate(auditLayout)).toEqual([]);
    await button('Bank').click();
  }
});
