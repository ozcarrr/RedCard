// POST /api/auth/register, POST /api/auth/login
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { hashPassword, verifyPassword } from '../auth/password.ts';
import { signToken } from '../auth/jwt.ts';
import { recordIssuedToken } from '../auth/registry.ts';
import type { Queryable } from '../db/pool.ts';
import { solve } from '../challenges/engine.ts';
import { HttpError, badRequest, conflict } from '../http/errors.ts';
import { body, stringField } from '../http/params.ts';
import { MANAGER_COLUMNS, managerSelf, type ManagerRow } from './shapes.ts';

export const STARTING_BUDGET = 100_000_000;
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Detection for `user-enumeration-login`: per client IP, remember which existing
// usernames got WRONG_PASSWORD and when a USER_NOT_FOUND was last seen, within
// the last ENUM_WINDOW_MS. It only counts responses; it never blocks or slows a
// login. Memory and per-request work are bounded: at most ENUM_MAX_CLIENTS
// clients and ENUM_MAX_CONFIRMED usernames each, so a long brute force of one
// account stays O(1) per request.
const ENUM_WINDOW_MS = 15 * 60 * 1000;
const ENUM_MIN_CONFIRMED = 3;
const ENUM_MAX_CONFIRMED = 50;
const ENUM_MAX_CLIENTS = 1000;

interface EnumState {
  /** Confirmed (lower-cased) username → when it last got WRONG_PASSWORD; oldest first. */
  confirmed: Map<string, number>;
  /** When this client last got USER_NOT_FOUND (0 = never, in the window). */
  lastNotFoundAt: number;
}

function enumerationTracker() {
  // Least-recently-active client first (entries are re-inserted on every use).
  const byClient = new Map<string, EnumState>();

  return {
    /**
     * Records one login failure (`username` null = USER_NOT_FOUND). Returns the
     * confirmed usernames once the oracle has clearly been used, else null.
     */
    record(client: string, username: string | null): string[] | null {
      const now = Date.now();
      const state = byClient.get(client) ?? { confirmed: new Map<string, number>(), lastNotFoundAt: 0 };
      byClient.delete(client);
      byClient.set(client, state);
      if (byClient.size > ENUM_MAX_CLIENTS) byClient.delete(byClient.keys().next().value!);

      if (username === null) {
        state.lastNotFoundAt = now;
      } else {
        const name = username.toLowerCase();
        state.confirmed.delete(name); // re-insert: the Map stays ordered by time
        state.confirmed.set(name, now);
        if (state.confirmed.size > ENUM_MAX_CONFIRMED) state.confirmed.delete(state.confirmed.keys().next().value!);
      }
      // Drop confirmations older than the window (oldest first, so this stops early).
      for (const [name, at] of state.confirmed) {
        if (now - at < ENUM_WINDOW_MS) break;
        state.confirmed.delete(name);
      }

      const sawNotFound = state.lastNotFoundAt > 0 && now - state.lastNotFoundAt < ENUM_WINDOW_MS;
      if (state.confirmed.size < ENUM_MIN_CONFIRMED || !sawNotFound) return null;
      byClient.delete(client); // start over, e.g. after a db:reset
      return [...state.confirmed.keys()];
    },
  };
}

/** Marks `user-enumeration-login` solved; a failure is logged, never surfaced. */
async function solveEnumeration(db: Queryable, ip: string | undefined, confirmed: string[]): Promise<void> {
  try {
    await solve('user-enumeration-login', { ip, confirmed_usernames: confirmed }, db);
  } catch (err) {
    console.error('[auth] could not record user-enumeration-login solve:', (err as Error).message);
  }
}

function accountExists() {
  return conflict('Username or email already in use', 'ACCOUNT_EXISTS');
}

export function authRouter(ctx: AppContext): Router {
  const router = Router();
  const enumeration = enumerationTracker();

  router.post('/register', async (req, res) => {
    const b = body(req);
    const username = stringField(b, 'username', { required: true, max: 32 })!;
    const email = stringField(b, 'email', { required: true, max: 254 })!.toLowerCase();
    const password = stringField(b, 'password', { required: true, min: 6, max: 128, trim: false })!;
    const localeRaw = stringField(b, 'locale', { max: 5 }) ?? 'en';

    if (!USERNAME_RE.test(username)) {
      throw badRequest('Username must be 3–32 characters: letters, digits, "_", "." or "-"', 'VALIDATION_ERROR');
    }
    if (!EMAIL_RE.test(email)) throw badRequest('"email" is not a valid email address', 'VALIDATION_ERROR');
    if (localeRaw !== 'en' && localeRaw !== 'es') throw badRequest('"locale" must be "en" or "es"', 'VALIDATION_ERROR');

    const client = await ctx.db.connect();
    let manager: ManagerRow;
    try {
      await client.query('BEGIN');
      // One generic answer for both cases, so registration doesn't tell an
      // attacker whether a given email already has an account.
      const taken = await client.query(
        'SELECT 1 FROM managers WHERE lower(username) = lower($1) OR lower(email) = lower($2) LIMIT 1',
        [username, email],
      );
      if (taken.rowCount) throw accountExists();

      const inserted = await client.query<ManagerRow>(
        `INSERT INTO managers (username, email, display_name, role, password_hash, budget, locale)
         VALUES ($1, $2, $1, 'manager', $3, $4, $5)
         RETURNING ${MANAGER_COLUMNS}`,
        [username, email, hashPassword(password), STARTING_BUDGET, localeRaw],
      );
      manager = inserted.rows[0]!;
      await client.query('INSERT INTO squads (manager_id, name, formation, is_private) VALUES ($1, $2, $3, false)', [
        manager.id,
        `${username} XI`,
        '4-4-2',
      ]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      // A concurrent registration can still hit the UNIQUE constraints.
      if ((err as { code?: string }).code === '23505') throw accountExists();
      throw err;
    } finally {
      client.release();
    }

    const signed = signToken({ id: manager.id, username: manager.username, role: manager.role }, ctx.config.jwtSecret);
    await recordIssuedToken(ctx.db, signed, manager.id);
    res.status(201).json({ token: signed.token, manager: managerSelf(manager) });
  });

  router.post('/login', async (req, res) => {
    const b = body(req);
    const username = stringField(b, 'username', { required: true, max: 254 })!;
    const password = stringField(b, 'password', { required: true, max: 128, trim: false })!;

    const { rows } = await ctx.db.query<ManagerRow & { password_hash: string }>(
      `SELECT ${MANAGER_COLUMNS}, password_hash FROM managers WHERE username = $1`,
      [username],
    );
    const row = rows[0];
    // VULN(user-enumeration-login): distinct errors for "no such user" and "wrong password" reveal which usernames exist (CWE-204 / A07:2025).
    if (!row) {
      const confirmed = enumeration.record(req.ip ?? 'unknown', null);
      if (confirmed) await solveEnumeration(ctx.db, req.ip, confirmed);
      throw new HttpError(401, 'USER_NOT_FOUND', 'No manager with that username');
    }
    if (!verifyPassword(password, row.password_hash)) {
      const confirmed = enumeration.record(req.ip ?? 'unknown', row.username);
      if (confirmed) await solveEnumeration(ctx.db, req.ip, confirmed);
      throw new HttpError(401, 'WRONG_PASSWORD', 'Wrong password');
    }
    const signed = signToken({ id: row.id, username: row.username, role: row.role }, ctx.config.jwtSecret);
    await recordIssuedToken(ctx.db, signed, row.id);
    res.json({ token: signed.token, manager: managerSelf(row) });
  });

  return router;
}
