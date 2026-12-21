import { defineConfig } from 'vitest/config';

// Tests run against a REAL PostgreSQL database (default: the compose `db`
// service, database `redcard_test`). test/global-setup.ts creates it if needed
// and resets + seeds it once per run. Start it with: docker compose up -d db
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://redcard:redcard@127.0.0.1:5432/redcard_test';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup.ts'],
    // The app's shared pool (src/db/pool.ts) reads DATABASE_URL.
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      TEST_DATABASE_URL,
      LLM_PROVIDER: 'disabled',
      JWT_SECRET: 'test-secret',
    },
    // Test files share one database, so run them one at a time.
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
