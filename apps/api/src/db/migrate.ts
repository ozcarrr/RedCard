// Applies apps/api/migrations/*.sql in filename order, once each.
// Applied files are tracked in the `schema_migrations` table.
// Usage: npm run db:migrate   (or: node apps/api/src/db/migrate.ts)
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { createMaintenancePool, getPool } from './pool.ts';

export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

export async function runMigrations(pool: pg.Pool = getPool()): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    // Serialise concurrent migrators (e.g. two containers starting at once).
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await client.query<{ filename: string }>('SELECT filename FROM schema_migrations');
    const done = new Set(rows.map((r) => r.filename));

    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied.push(file);
        console.log(`[migrate] applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`, { cause: err });
      }
    }
    if (applied.length === 0) console.log('[migrate] database is up to date');
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
  return applied;
}

if (import.meta.main) {
  const pool = createMaintenancePool();
  try {
    await runMigrations(pool);
  } catch (err) {
    console.error('[migrate]', (err as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
