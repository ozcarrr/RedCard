// GET /api/leagues
import { Router } from 'express';
import type { AppContext } from '../context.ts';

export function leaguesRouter(ctx: AppContext): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    const { rows } = await ctx.db.query(
      `SELECT l.id, l.slug, l.name, l.country, l.season, l.source_url,
              (SELECT count(*) FROM clubs c WHERE c.league_id = l.id)::int AS club_count
         FROM leagues l ORDER BY l.id`,
    );
    res.json({ items: rows, total: rows.length });
  });
  return router;
}
