import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Leave CPU headroom for real socket deadlines and their child server processes.
    maxWorkers: 4,
    minWorkers: 1,
    projects: [
      { test: { name: 'node', environment: 'node', include: ['shared/**/*.test.ts', 'server/**/*.test.ts', 'simulator/**/*.test.ts'] } },
      { test: { name: 'client', environment: 'jsdom', include: ['client/**/*.test.{ts,tsx}'], setupFiles: ['client/src/test-setup.ts'] } },
    ],
  },
});
