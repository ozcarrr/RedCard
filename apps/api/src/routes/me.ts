// GET /api/me, PATCH /api/me
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { solve } from '../challenges/engine.ts';
import { badRequest, notFound } from '../http/errors.ts';
import { body, stringField, toPositiveInt } from '../http/params.ts';
import { MANAGER_COLUMNS, managerSelf, type ManagerRow } from './shapes.ts';

type FieldRule = (b: Record<string, unknown>, ctx: AppContext) => unknown;

/**
 * Validation rules for the columns of `managers` that a profile update can carry.
 * Each rule returns the value to store or throws a 400. Which of these a manager
 * may change about themselves is decided by PROTECTED_FIELDS below.
 */
const FIELD_RULES: Record<string, FieldRule> = {
  display_name: (b) => stringField(b, 'display_name', { required: true, max: 64 }),
  bio: (b) => (b.bio === null ? null : stringField(b, 'bio', { max: 500 })),
  locale: (b) => {
    if (b.locale !== 'en' && b.locale !== 'es') throw badRequest('"locale" must be "en" or "es"', 'VALIDATION_ERROR');
    return b.locale;
  },
  favourite_club_id: async (b, ctx) => {
    if (b.favourite_club_id === null) return null;
    const clubId = toPositiveInt(b.favourite_club_id);
    if (clubId === undefined) throw badRequest('"favourite_club_id" must be a club id or null', 'VALIDATION_ERROR');
    const club = await ctx.db.query('SELECT 1 FROM clubs WHERE id = $1', [clubId]);
    if (!club.rowCount) throw badRequest('Unknown club', 'VALIDATION_ERROR');
    return clubId;
  },
  username: (b) => stringField(b, 'username', { required: true, min: 3, max: 32 }),
  email: (b) => stringField(b, 'email', { required: true, max: 254 }),
  role: (b) => {
    if (b.role !== 'manager' && b.role !== 'admin') throw badRequest('"role" must be "manager" or "admin"', 'VALIDATION_ERROR');
    return b.role;
  },
  budget: (b) => {
    const v = b.budget;
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
      throw badRequest('"budget" must be a whole number of euros, 0 or more', 'VALIDATION_ERROR');
    }
    return v;
  },
};

// Account and identity columns a manager must never change on their own profile.
// Everything else in the body that matches a column is applied.
// VULN(mass-assignment-budget): a deny-list instead of an allow-list (CWE-915 / A08:2025).
// `budget` was never added to it, so PATCH /api/me {"budget": ...} rewrites the transfer kitty.
const PROTECTED_FIELDS = new Set(['id', 'role', 'password_hash', 'username', 'email', 'created_at']);

export function meRouter(ctx: AppContext): Router {
  const router = Router();
  router.use(requireAuth);

  async function loadSelf(id: number) {
    const { rows } = await ctx.db.query<ManagerRow>(`SELECT ${MANAGER_COLUMNS} FROM managers WHERE id = $1`, [id]);
    if (!rows[0]) throw notFound('Manager not found');
    return rows[0];
  }

  router.get('/', async (req, res) => {
    res.json(managerSelf(await loadSelf(currentUser(req).id)));
  });

  router.patch('/', async (req, res) => {
    const user = currentUser(req);
    const b = body(req);

    const applied: string[] = [];
    const sets: string[] = [];
    const values: unknown[] = [];
    for (const field of Object.keys(b)) {
      if (PROTECTED_FIELDS.has(field)) continue; // silently ignored
      const rule = Object.hasOwn(FIELD_RULES, field) ? FIELD_RULES[field] : undefined;
      if (!rule) continue; // not a column: ignore
      values.push(await rule(b, ctx));
      sets.push(`${field} = $${values.length}`);
      applied.push(field);
    }

    if (sets.length === 0) {
      res.json(managerSelf(await loadSelf(user.id)));
      return;
    }

    // The old budget is read under the row lock and the new one comes from the
    // UPDATE itself, so a concurrent credit (an accepted offer, a market sale)
    // can't make an untampered PATCH look like a budget change.
    values.push(user.id);
    let oldBudget: ManagerRow['budget'];
    let newBudget: ManagerRow['budget'];
    const client = await ctx.db.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query<Pick<ManagerRow, 'budget'>>(
        'SELECT budget FROM managers WHERE id = $1 FOR UPDATE',
        [user.id],
      );
      if (!locked.rows[0]) throw notFound('Manager not found');
      oldBudget = locked.rows[0].budget;
      const updated = await client.query<Pick<ManagerRow, 'budget'>>(
        `UPDATE managers SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING budget`,
        values,
      );
      newBudget = updated.rows[0]!.budget;
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    const after = await loadSelf(user.id);

    // Detection only: the budget should only ever change through transfers.
    if (applied.includes('budget') && newBudget !== oldBudget) {
      await solve('mass-assignment-budget', {
        manager_id: user.id,
        old_budget: oldBudget,
        new_budget: newBudget,
      });
    }
    res.json(managerSelf(after));
  });

  return router;
}
