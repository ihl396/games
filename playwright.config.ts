import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  workers: 2,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 12_000 },
  globalSetup: './e2e/setup.ts',
  reporter: [['./e2e/reporter.ts'], ['html', { open: 'never' }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure', reducedMotion: 'reduce', actionTimeout: 12_000 },
  projects: [
    { name: 'questions-chromium', testMatch: 'questions.spec.ts', use: { browserName: 'chromium' } },
    { name: 'audio-chromium', testMatch: 'audio.spec.ts', use: { browserName: 'chromium' } },
    { name: 'ui-chromium', snapshotPathTemplate: '{testDir}/snapshots/{arg}{ext}', testMatch: 'ui.spec.ts', use: { browserName: 'chromium' } },
    { name: 'party-chromium', testMatch: 'party.spec.ts', use: { browserName: 'chromium' } },
    { name: 'party-webkit', testMatch: 'party.spec.ts', use: { browserName: 'webkit' } },
    { name: 'layout-chromium', testMatch: /(?:layout|audit-checks)\.spec\.ts/, use: { browserName: 'chromium' } },
    { name: 'layout-webkit', testMatch: 'layout.spec.ts', grep: /(?:player|join) catalogue/, use: { browserName: 'webkit' } },
  ],
});
