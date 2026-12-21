// Per-file setup: close the shared pool after each test file.
import { afterAll } from 'vitest';
import { closePool } from '../src/db/pool.ts';

afterAll(async () => {
  await closePool();
});
