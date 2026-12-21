// POST /api/auth/register, POST /api/auth/login
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { hashPassword, verifyPassword } from '../auth/password.ts';
import { signToken } from '../auth/jwt.ts';
import { HttpError, badRequest, conflict } from '../http/errors.ts';
import { body, stringField } from '../http/params.ts';
import { MANAGER_COLUMNS, managerSelf, type ManagerRow } from './shapes.ts';

export const STARTING_BUDGET = 100_000_000;
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function accountExists() {
  return conflict('Username or email already in use', 'ACCOUNT_EXISTS');
}

export function authRouter(ctx: AppContext): Router {
  const router = Router();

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

    const token = signToken({ id: manager.id, username: manager.username, role: manager.role }, ctx.config.jwtSecret);
    res.status(201).json({ token, manager: managerSelf(manager) });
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
    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Wrong username or password');
    }
    const token = signToken({ id: row.id, username: row.username, role: row.role }, ctx.config.jwtSecret);
    res.json({ token, manager: managerSelf(row) });
  });

  return router;
}
