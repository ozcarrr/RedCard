// Drops and recreates the `public` schema, re-runs all migrations and loads
// the seed data. DESTROYS ALL DATA in the configured database.
// Usage: npm run db:reset   (or: node apps/api/src/db/reset.ts)
import type pg from 'pg';
import { createMaintenancePool, getPool } from './pool.ts';
import { runMigrations } from './migrate.ts';
import { loadSeed } from './load-seed.ts';
import { syncChallenges } from '../challenges/engine.ts';

export async function resetDatabase(pool: pg.Pool = getPool()): Promise<void> {
  console.log('[reset] dropping and recreating schema "public"');
  await pool.query('DROP SCHEMA IF EXISTS public CASCADE');
  await pool.query('CREATE SCHEMA public');
  await runMigrations(pool);
  await loadSeed(pool);
  await syncChallenges(pool);
  console.log('[reset] done');
}

if (import.meta.main) {
  // No statement timeout here: the seed load must never be cut off.
  const pool = createMaintenancePool();
  try {
    await resetDatabase(pool);
  } catch (err) {
    console.error('[reset]', (err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
