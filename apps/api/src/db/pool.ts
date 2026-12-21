import pg from 'pg';
import { config } from '../config.ts';

// Type parsing (global for every pg client in this process):
// - BIGINT (int8, OID 20) → number. Budgets and market values stay far below 2^53.
// - DATE (OID 1082) → 'YYYY-MM-DD' string, instead of a local-midnight Date.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

/** Anything that can run a query: a pool or a checked-out client. */
export interface Queryable {
  query<R extends pg.QueryResultRow = any>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>>;
}

let pool: pg.Pool | undefined;

export interface PoolOptions {
  connectionString?: string;
  max?: number;
  /**
   * Server-side `statement_timeout` in ms; 0 disables it. Defaults to
   * DB_STATEMENT_TIMEOUT_MS (5000). Containment: an injected `pg_sleep()` or a
   * runaway query in a challenge can't hold a connection forever.
   */
  statementTimeoutMs?: number;
}

export function createPool(opts: PoolOptions = {}): pg.Pool {
  const timeout = opts.statementTimeoutMs ?? config.dbStatementTimeoutMs;
  const p = new pg.Pool({
    connectionString: opts.connectionString ?? config.databaseUrl,
    max: opts.max ?? 10,
    connectionTimeoutMillis: 3000,
    // Sent as a startup parameter, so it applies to every statement on the connection.
    ...(timeout > 0 ? { statement_timeout: timeout } : {}),
  });
  p.on('error', (err) => {
    console.error('[db] idle client error:', err.message);
  });
  return p;
}

/**
 * Pool for maintenance scripts (migrate / reset / bootstrap): no statement
 * timeout, so long migrations and the seed load are never cut off.
 */
export function createMaintenancePool(connectionString?: string): pg.Pool {
  return createPool({ connectionString, max: 2, statementTimeoutMs: 0 });
}

/** Lazily-created shared connection pool (DATABASE_URL), with the statement timeout. */
export function getPool(): pg.Pool {
  if (!pool) pool = createPool();
  return pool;
}

/** Returns true if the database answers `SELECT 1`. Never throws. */
export async function isDbUp(): Promise<boolean> {
  try {
    await getPool().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = undefined;
    await p.end();
  }
}
