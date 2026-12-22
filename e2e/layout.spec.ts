import { test, expect } from '@playwright/test';
import { auditLayout } from './layout-audit';
import { exceptionFor } from './layout-exceptions';
import type { Surface } from './layout-types';

const sizes: Record<Surface, { width: number; height: number }[]> = {
  display: [{ width: 1920, height: 1080 }, { width: 3840, height: 2160 }],
  player: [{ width: 390, height: 844 }, { width: 320, height: 568 }],
  join: [{ width: 390, height: 844 }, { width: 320, height: 568 }],
  host: [{ width: 1440, height: 900 }, { width: 390, height: 844 }],
};

for (const surface of Object.keys(sizes) as Surface[]) for (const viewport of sizes[surface]) {
  test(`${surface} catalogue at ${viewport.width}×${viewport.height}`, async ({ browser }, testInfo) => {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce', isMobile: surface === 'player' || surface === 'join', hasTouch: surface === 'player' || surface === 'join' });
    const page = await context.newPage();
    const exceptions: string[] = [];
    const failures: string[] = [];
    try {
      await page.goto(process.env.E2E_CATALOGUE_URL!);
      await page.waitForFunction(() => !!window.catalogueHarness, undefined, { timeout: 15_000 });
      const names = await page.evaluate(surface => window.catalogueHarness.names(surface), surface);
      expect(names.length, `${surface}: catalogue must contain states`).toBeGreaterThan(0);
      expect(new Set(names).size, `${surface}: every state must have a unique name`).toBe(names.length);
      for (const state of names) await test.step(`${surface} / ${state} / ${viewport.width}×${viewport.height} / ${page.url()}`, async () => {
        await page.evaluate(({ surface, state }) => window.catalogueHarness.render(surface, state), { surface, state });
        const issues = await page.evaluate(auditLayout);
        const unexpected = issues.filter(issue => {
          const exception = exceptionFor(surface, state, issue);
          if (exception) exceptions.push(`${surface} / ${state}: ${exception.reason}\n${JSON.stringify(issue)}`);
          return !exception;
        });
        if (unexpected.length) {
          const detail = `LAYOUT ${surface} / ${state} at ${viewport.width}×${viewport.height}\nURL ${page.url()}\nExpected: no offscreen, clipped, overlapping text or horizontal overflow.\nActual:\n${JSON.stringify(unexpected, null, 2)}`;
          failures.push(detail);
          expect.soft(unexpected, detail).toEqual([]);
        }
      });
      await testInfo.attach('catalogue coverage', { body: `${surface}: audited all ${names.length} exported states at ${viewport.width}×${viewport.height}`, contentType: 'text/plain' });
    } finally {
      if (exceptions.length) await testInfo.attach('explicit known layout exceptions', { body: exceptions.join('\n'), contentType: 'text/plain' });
      if (failures.length) await testInfo.attach('layout failures with geometry', { body: failures.join('\n\n'), contentType: 'text/plain' });
      await context.close();
    }
  });
}
