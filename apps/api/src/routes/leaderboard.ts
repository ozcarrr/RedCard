// GET /api/leaderboard?scope=overall|league&league=<slug>&matchday=&sort=points|exact|played&page=&page_size=
// Ranks managers by the points their match predictions earned (v0.3 "Matchday").
// Only managers with at least one scored prediction in the scope are listed.
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { badRequest } from '../http/errors.ts';
import { pagination, queryInt, queryString } from '../http/params.ts';
import { realNow, settleDueFixtures } from '../lib/season-clock.ts';

/**
 * Allow-listed sort orders, each mapped to a fixed ORDER BY. The request value is
 * only ever used as a key into this map. Ties always end on the manager id, so
 * the ranking is stable.
 */
export const LEADERBOARD_SORTS: Readonly<Record<string, string>> = {
  points: 'points DESC, exact DESC, manager_id ASC',
  exact: 'exact DESC, points DESC, manager_id ASC',
  played: 'played DESC, points DESC, exact DESC, manager_id ASC',
};

export function leaderboardRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const league = queryString(req, 'league') ?? null;
    const scope = queryString(req, 'scope') ?? (league ? 'league' : 'overall');
    if (scope !== 'overall' && scope !== 'league') {
      throw badRequest('"scope" must be "overall" or "league"', 'INVALID_PARAM');
    }
    if (scope === 'league' && !league) throw badRequest('"league" is required when scope is "league"', 'INVALID_PARAM');
    if (scope === 'overall' && league) throw badRequest('"league" is only allowed when scope is "league"', 'INVALID_PARAM');
    const matchday = queryInt(req, 'matchday') ?? null;
    const sort = queryString(req, 'sort') ?? 'points';
    if (!Object.hasOwn(LEADERBOARD_SORTS, sort)) {
      throw badRequest('"sort" must be one of: points, exact, played', 'INVALID_PARAM');
    }
    const orderBy = LEADERBOARD_SORTS[sort]!;
    const { page, pageSize, offset } = pagination(req);

    await settleDueFixtures(ctx.db, realNow(ctx));

    const { rows } = await ctx.db.query<{
      rank: number;
      manager_id: number;
      username: string;
      display_name: string;
      points: number;
      exact: number;
      played: number;
      total: number;
    }>(
      `WITH totals AS (
         SELECT p.manager_id,
                sum(p.points)::int AS points,
                count(*) FILTER (WHERE p.points = 3)::int AS exact,
                count(*)::int AS played
           FROM predictions p
           JOIN fixtures f ON f.id = p.fixture_id
           JOIN leagues l ON l.id = f.league_id
          WHERE p.points IS NOT NULL
            AND ($1::text IS NULL OR l.slug = $1)
            AND ($2::int IS NULL OR f.matchday = $2)
          GROUP BY p.manager_id
       ), ranked AS (
         SELECT row_number() OVER (ORDER BY ${orderBy})::int AS rank, t.*
           FROM totals t
       )
       SELECT r.rank, r.manager_id, m.username, m.display_name, r.points, r.exact, r.played,
              count(*) OVER ()::int AS total
         FROM ranked r
         JOIN managers m ON m.id = r.manager_id
        ORDER BY r.rank
        LIMIT $3 OFFSET $4`,
      [league, matchday, pageSize, offset],
    );

    let total = rows[0]?.total;
    if (total === undefined) {
      // Past the last page (or empty): count separately so `total` stays right.
      const count = await ctx.db.query<{ n: number }>(
        `SELECT count(DISTINCT p.manager_id)::int AS n
           FROM predictions p
           JOIN fixtures f ON f.id = p.fixture_id
           JOIN leagues l ON l.id = f.league_id
          WHERE p.points IS NOT NULL
            AND ($1::text IS NULL OR l.slug = $1)
            AND ($2::int IS NULL OR f.matchday = $2)`,
        [league, matchday],
      );
      total = count.rows[0]!.n;
    }

    res.json({
      scope,
      league,
      matchday,
      sort,
      items: rows.map(({ total: _total, ...r }) => r),
      total,
      page,
      page_size: pageSize,
    });
  });

  return router;
}
