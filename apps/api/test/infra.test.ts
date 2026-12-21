// Containment / infrastructure tests (not challenges): Host-header guard,
// JWT secret fallback, DB statement timeout and the first-start bootstrap.
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { DEFAULT_ALLOWED_HOSTS, loadConfig } from '../src/config.ts';
import { createMaintenancePool, createPool, getPool } from '../src/db/pool.ts';
import { bootstrapDatabase } from '../src/db/bootstrap.ts';
import { TEST_DATABASE_URL } from '../vitest.config.ts';

function app(env: Record<string, string> = {}) {
  return createApp({ config: loadConfig(env), checkDb: async () => true, serveWeb: false });
}

describe('Host header guard (DNS rebinding)', () => {
  it('accepts loopback names (supertest sends Host: 127.0.0.1:<port>)', async () => {
    const a = app();
    expect((await request(a).get('/api/health')).status).toBe(200);
    for (const host of ['localhost', 'localhost:3000', '127.0.0.1:3000', '[::1]:3000', 'LocalHost:5173']) {
      const res = await request(a).get('/api/health').set('Host', host);
      expect(res.status, host).toBe(200);
    }
  });

  it('rejects any other Host with 421 MISDIRECTED_REQUEST, before routing', async () => {
    const a = app();
    for (const host of ['evil.example', 'evil.example:3000', '127.0.0.1.nip.io', '192.168.1.10:3000', '0.0.0.0']) {
      const res = await request(a).get('/api/health').set('Host', host);
      expect(res.status, host).toBe(421);
      expect(res.body.error.code).toBe('MISDIRECTED_REQUEST');
    }
    const post = await request(a).post('/api/auth/login').set('Host', 'evil.example').send({ username: 'x', password: 'y' });
    expect(post.status).toBe(421);
  });

  it('REDCARD_ALLOWED_HOSTS replaces the list', async () => {
    expect(loadConfig({}).allowedHosts).toEqual([...DEFAULT_ALLOWED_HOSTS]);
    const a = app({ REDCARD_ALLOWED_HOSTS: ' RedCard.Test , 127.0.0.1 ' });
    expect((await request(a).get('/api/health').set('Host', 'redcard.test:8080')).status).toBe(200);
    expect((await request(a).get('/api/health').set('Host', '127.0.0.1')).status).toBe(200);
    expect((await request(a).get('/api/health').set('Host', 'localhost')).status).toBe(421);
  });
});

describe('JWT secret fallback', () => {
  // VULN(jwt-weak-secret): when JWT_SECRET is empty/unset/change-me the server
  // signs with a fixed, guessable built-in secret (same value across restarts),
  // which is the `jwt-weak-secret` challenge.
  it('falls back to the weak built-in secret when JWT_SECRET is empty or the placeholder', () => {
    const a = loadConfig({});
    const b = loadConfig({ JWT_SECRET: 'change-me' });
    const c = loadConfig({ JWT_SECRET: '   ' });
    expect(a.jwtSecret).toBe('football');
    expect(a.jwtSecretGenerated).toBe(true);
    expect(b.jwtSecret).toBe(a.jwtSecret);
    expect(b.jwtSecretGenerated).toBe(true);
    expect(c.jwtSecret).toBe(a.jwtSecret);
    expect(c.jwtSecretGenerated).toBe(true);
    expect(a.jwtSecret).not.toBe('change-me');
  });

  it('uses JWT_SECRET when it is set', () => {
    const cfg = loadConfig({ JWT_SECRET: 'my-own-secret' });
    expect(cfg.jwtSecret).toBe('my-own-secret');
    expect(cfg.jwtSecretGenerated).toBe(false);
  });
});

describe('DB statement timeout', () => {
  it('defaults to 5 s on the app pool and is configurable', async () => {
    const { rows } = await getPool().query<{ statement_timeout: string }>('SHOW statement_timeout');
    expect(rows[0]!.statement_timeout).toBe('5s');
    expect(loadConfig({ DB_STATEMENT_TIMEOUT_MS: '1234' }).dbStatementTimeoutMs).toBe(1234);
    expect(loadConfig({ DB_STATEMENT_TIMEOUT_MS: 'nope' }).dbStatementTimeoutMs).toBe(5000);
  });

  it('cancels long statements (57014) but maintenance pools have none', async () => {
    const short = createPool({ connectionString: TEST_DATABASE_URL, max: 1, statementTimeoutMs: 200 });
    const maint = createMaintenancePool(TEST_DATABASE_URL);
    try {
      await expect(short.query('SELECT pg_sleep(1)')).rejects.toMatchObject({ code: '57014' });
      const { rows } = await maint.query<{ statement_timeout: string }>('SHOW statement_timeout');
      expect(rows[0]!.statement_timeout).toBe('0');
    } finally {
      await short.end();
      await maint.end();
    }
  });
});

describe('first-start bootstrap', () => {
  // A scratch database next to the test database, created empty and dropped afterwards.
  const target = new URL(TEST_DATABASE_URL);
  const dbName = `${decodeURIComponent(target.pathname.slice(1))}_bootstrap`;
  const scratchUrl = new URL(TEST_DATABASE_URL);
  scratchUrl.pathname = `/${dbName}`;
  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = '/postgres';

  async function admin(sql: string): Promise<void> {
    const client = new pg.Client({ connectionString: adminUrl.toString() });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  }

  beforeAll(async () => {
    expect(dbName).toMatch(/^[A-Za-z0-9_]+$/);
    await admin(`DROP DATABASE IF EXISTS "${dbName}"`);
    await admin(`CREATE DATABASE "${dbName}"`);
  });

  afterAll(async () => {
    await admin(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  });

  it('seeds an empty database once and leaves it alone on later starts', async () => {
    const pool = createMaintenancePool(scratchUrl.toString());
    const log = console.log;
    console.log = () => {};
    try {
      const counts = async () =>
        (
          await pool.query<{ managers: number; players: number; notes: number; challenges: number }>(
            `SELECT (SELECT count(*) FROM managers)::int AS managers, (SELECT count(*) FROM players)::int AS players,
                    (SELECT count(*) FROM scouting_notes)::int AS notes, (SELECT count(*) FROM challenges)::int AS challenges`,
          )
        ).rows[0]!;

      const first = await bootstrapDatabase(pool);
      expect(first.seeded).toBe(true);
      expect(first.migrated.length).toBeGreaterThan(0);
      const afterFirst = await counts();
      expect(afterFirst.managers).toBeGreaterThan(0);
      expect(afterFirst.players).toBeGreaterThan(0);
      expect(afterFirst.notes).toBeGreaterThan(0);
      expect(afterFirst.challenges).toBeGreaterThan(0);

      // Simulate play between restarts: the data must survive the next start.
      await pool.query(`UPDATE managers SET bio = 'changed by a player' WHERE id = 1`);

      const second = await bootstrapDatabase(pool);
      expect(second).toEqual({ migrated: [], seeded: false });
      expect(await counts()).toEqual(afterFirst);
      const { rows } = await pool.query<{ bio: string }>('SELECT bio FROM managers WHERE id = 1');
      expect(rows[0]!.bio).toBe('changed by a player');
    } finally {
      console.log = log;
      await pool.end();
    }
  });
});
