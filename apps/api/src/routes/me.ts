// GET /api/me, PATCH /api/me
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { badRequest, notFound } from '../http/errors.ts';
import { body, stringField, toPositiveInt } from '../http/params.ts';
import { MANAGER_COLUMNS, managerSelf, type ManagerRow } from './shapes.ts';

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

    // Explicit allow-list: anything else in the body (role, budget, email, ...) is ignored.
    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };

    if ('display_name' in b) {
      set('display_name', stringField(b, 'display_name', { required: true, max: 64 }));
    }
    if ('bio' in b) {
      set('bio', b.bio === null ? null : stringField(b, 'bio', { max: 500 }));
    }
    if ('locale' in b) {
      if (b.locale !== 'en' && b.locale !== 'es') throw badRequest('"locale" must be "en" or "es"', 'VALIDATION_ERROR');
      set('locale', b.locale);
    }
    if ('favourite_club_id' in b) {
      if (b.favourite_club_id === null) {
        set('favourite_club_id', null);
      } else {
        const clubId = toPositiveInt(b.favourite_club_id);
        if (clubId === undefined) throw badRequest('"favourite_club_id" must be a club id or null', 'VALIDATION_ERROR');
        const club = await ctx.db.query('SELECT 1 FROM clubs WHERE id = $1', [clubId]);
        if (!club.rowCount) throw badRequest('Unknown club', 'VALIDATION_ERROR');
        set('favourite_club_id', clubId);
      }
    }

    if (sets.length > 0) {
      values.push(user.id);
      await ctx.db.query(`UPDATE managers SET ${sets.join(', ')} WHERE id = $${values.length}`, values);
    }
    res.json(managerSelf(await loadSelf(user.id)));
  });

  return router;
}
