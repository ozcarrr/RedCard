// Shared test helpers. Phase 3 exploit tests (test/exploits/<id>.test.ts) reuse these.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import type pg from 'pg';
import request from 'supertest';
import { expect } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { getPool } from '../src/db/pool.ts';
import { SEED_DATA_DIR } from '../src/paths.ts';
import { TEST_ADMIN_PASSWORD } from './global-setup.ts';

export interface SeedManagerCreds {
  id: number;
  username: string;
  password: string;
  role: 'admin' | 'manager';
  locale: 'en' | 'es';
}

/**
 * Seed managers with their plaintext passwords (packages/seed/data/managers.json).
 * The admin's password is `null` in the seed data (generated per install); the
 * test database is seeded with TEST_ADMIN_PASSWORD instead (see global-setup.ts).
 */
export const SEED_MANAGERS: SeedManagerCreds[] = (
  JSON.parse(readFileSync(path.join(SEED_DATA_DIR, 'managers.json'), 'utf8')) as Array<
    Omit<SeedManagerCreds, 'password'> & { password: string | null }
  >
).map(({ id, username, password, role, locale }) => ({
  id,
  username,
  password: password ?? TEST_ADMIN_PASSWORD,
  role,
  locale,
}));

export { TEST_ADMIN_PASSWORD };

export function seedManager(username: string): SeedManagerCreds {
  const m = SEED_MANAGERS.find((x) => x.username === username);
  if (!m) throw new Error(`No seed manager "${username}"`);
  return m;
}

/** The seed admin (id 1). */
export const ADMIN = seedManager('admin');

/**
 * A fresh Express app wired to the test database. `env` overrides environment
 * variables for the config, e.g. `makeApp({ LLM_PROVIDER: 'mock' })`.
 */
export function makeApp(env: Record<string, string | undefined> = {}): Express {
  return createApp({ config: loadConfig({ ...process.env, ...env }), serveWeb: false });
}

/** The shared pool, pointed at the test database. */
export function db(): pg.Pool {
  return getPool();
}

export function bearer(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

export interface Session {
  token: string;
  manager: { id: number; username: string; role: string; budget: number; [k: string]: unknown };
}

/** Logs in (password defaults to the seed password for seed users). */
export async function login(app: Express, username: string, password?: string): Promise<Session> {
  const res = await request(app)
    .post('/api/auth/login')
    .send({ username, password: password ?? seedManager(username).password });
  expect(res.status, `login ${username}: ${JSON.stringify(res.body)}`).toBe(200);
  return res.body as Session;
}

let counter = 0;

/** Registers a brand-new manager (€100M budget, empty squad). */
export async function registerManager(
  app: Express,
  opts: { prefix?: string; locale?: 'en' | 'es' } = {},
): Promise<Session & { username: string; password: string }> {
  counter += 1;
  const username = `${opts.prefix ?? 't'}_${Date.now().toString(36)}${process.pid.toString(36)}${counter}`.slice(0, 32);
  const password = 'test-password-1';
  const res = await request(app)
    .post('/api/auth/register')
    .send({ username, email: `${username}@example.test`, password, locale: opts.locale ?? 'en' });
  expect(res.status, `register: ${JSON.stringify(res.body)}`).toBe(201);
  return { ...(res.body as Session), username, password };
}

export interface ChallengeJson {
  id: string;
  enabled: boolean;
  solved: boolean;
  solved_at: string | null;
  [k: string]: unknown;
}

/** One challenge as the scoreboard API returns it. */
export async function getChallenge(app: Express, id: string): Promise<ChallengeJson> {
  const res = await request(app).get('/api/challenges');
  expect(res.status).toBe(200);
  const c = (res.body as ChallengeJson[]).find((x) => x.id === id);
  if (!c) throw new Error(`Challenge ${id} not in /api/challenges`);
  return c;
}

/** Marks a challenge unsolved again (use in beforeAll/afterAll of exploit tests). */
export async function resetChallenge(id: string): Promise<void> {
  await db().query('UPDATE challenges SET solved_at = NULL, solved_context = NULL WHERE id = $1', [id]);
}

/** Ids of a manager's notes with the given visibility, lowest first. */
export async function noteIdsOf(managerId: number, visibility: 'private' | 'public'): Promise<number[]> {
  const { rows } = await db().query<{ id: number }>(
    'SELECT id FROM scouting_notes WHERE manager_id = $1 AND visibility = $2 ORDER BY id',
    [managerId, visibility],
  );
  return rows.map((r) => r.id);
}
