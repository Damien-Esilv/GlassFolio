import { defineConfig } from 'vitest/config';

/**
 * Contract of the local server (Docker, desktop app, `npm run dev`): `npm run test:server`.
 * Every file starts real server processes and talks to them over HTTP, so it runs apart from the unit tests.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/server/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
