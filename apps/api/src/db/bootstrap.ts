// First-start bootstrap: applies pending migrations and, only if the database
// has never been seeded (no managers and no players), loads the seed data and
// registers the challenges. Safe to run on every start: an existing database
// is never reloaded, duplicated or wiped (use `npm run db:reset` for that).
// Usage: npm run db:bootstrap   (or: node apps/api/src/db/bootstrap.ts)
// docker compose runs it before the server starts.
import type pg from 'pg';
import { createMaintenancePool } from './pool.ts';
import { runMigrations } from './migrate.ts';
import { loadSeed } from './load-seed.ts';
import { syncChallenges } from '../challenges/engine.ts';

/** Separate from the migration lock (727001), so the two never block each other. */
const BOOTSTRAP_LOCK = 727002;

export interface BootstrapResult {
  migrated: string[];
  seeded: boolean;
}

export async function bootstrapDatabase(pool: pg.Pool): Promise<BootstrapResult> {
  const migrated = await runMigrations(pool);

  // Hold a session-level lock while checking and seeding, so two containers
  // starting at once can't both load the seed. loadSeed() uses its own client.
  const lock = await pool.connect();
  let seeded = false;
  try {
    await lock.query('SELECT pg_advisory_lock($1)', [BOOTSTRAP_LOCK]);
    const { rows } = await lock.query<{ managers: boolean; players: boolean }>(
      'SELECT EXISTS (SELECT 1 FROM managers) AS managers, EXISTS (SELECT 1 FROM players) AS players',
    );
    const counts = rows[0]!;
    if (!counts.managers && !counts.players) {
      console.log('[bootstrap] empty database: loading seed data');
      await loadSeed(pool);
      seeded = true;
    } else if (!counts.managers) {
      console.warn('[bootstrap] no managers but players exist: not seeding. Run "npm run db:reset" to start over.');
    } else {
      console.log('[bootstrap] database already seeded: keeping existing data');
    }
    await syncChallenges(pool);
  } finally {
    await lock.query('SELECT pg_advisory_unlock($1)', [BOOTSTRAP_LOCK]).catch(() => {});
    lock.release();
  }
  return { migrated, seeded };
}

if (import.meta.main) {
  // No statement timeout here: the seed load must never be cut off.
  const pool = createMaintenancePool();
  try {
    await bootstrapDatabase(pool);
  } catch (err) {
    console.error('[bootstrap]', (err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
