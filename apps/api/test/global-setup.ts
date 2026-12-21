// Runs once per `vitest run`: makes sure the test database exists, then drops,
// migrates and seeds it (same code path as `npm run db:reset`).
import pg from 'pg';
import { TEST_DATABASE_URL } from '../vitest.config.ts';
import { resetDatabase } from '../src/db/reset.ts';

/**
 * Fixed admin password for the test database. The committed seed data has no
 * admin password (load-seed.ts generates one per install unless
 * REDCARD_ADMIN_PASSWORD is set), so the tests pin it here.
 */
export const TEST_ADMIN_PASSWORD = 'test-admin-password-1';

async function ensureDatabase(url: string): Promise<void> {
  const target = new URL(url);
  const dbName = decodeURIComponent(target.pathname.replace(/^\//, ''));
  if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error(`Unsupported test database name "${dbName}"`);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString(), connectionTimeoutMillis: 3000 });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `Cannot reach PostgreSQL for tests at ${admin.host} (${(err as Error).message}). ` +
        'Start it with "docker compose up -d db" or set TEST_DATABASE_URL.',
      { cause: err },
    );
  }
  try {
    const exists = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (!exists.rowCount) {
      await client.query(`CREATE DATABASE "${dbName}"`);
      console.log(`[test] created database ${dbName}`);
    }
  } finally {
    await client.end();
  }
}

export default async function setup(): Promise<void> {
  await ensureDatabase(TEST_DATABASE_URL);
  const pool = new pg.Pool({ connectionString: TEST_DATABASE_URL, max: 2 });
  const log = console.log;
  const prevAdminPassword = process.env.REDCARD_ADMIN_PASSWORD;
  process.env.REDCARD_ADMIN_PASSWORD = TEST_ADMIN_PASSWORD;
  console.log = () => {}; // keep reset/seed chatter out of the test output
  try {
    await resetDatabase(pool);
  } finally {
    console.log = log;
    if (prevAdminPassword === undefined) delete process.env.REDCARD_ADMIN_PASSWORD;
    else process.env.REDCARD_ADMIN_PASSWORD = prevAdminPassword;
    await pool.end();
  }
}
