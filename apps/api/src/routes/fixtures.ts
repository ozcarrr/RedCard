// GET /api/fixtures?league=<slug>&matchday=&club_id=&status=&from=&to=&page=&page_size=
// `from` / `to` are calendar dates (YYYY-MM-DD), both inclusive.
import { Router } from 'express';
import { solve } from '../challenges/engine.ts';
import type { AppContext } from '../context.ts';
import { badRequest } from '../http/errors.ts';
import { pagination, queryInt, queryString } from '../http/params.ts';
import { realNow, settleDueFixtures } from '../lib/season-clock.ts';

/** The PostgreSQL error fields pg puts on a DatabaseError (all optional). */
interface PgErrorFields {
  code?: string;
  severity?: string;
  position?: string;
  where?: string;
  file?: string;
  line?: string;
  routine?: string;
}

export function fixturesRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const league = queryString(req, 'league') ?? null;
    const matchday = queryInt(req, 'matchday') ?? null;
    const clubId = queryInt(req, 'club_id') ?? null;
    const status = queryString(req, 'status') ?? null;
    if (status !== null && status !== 'scheduled' && status !== 'finished') {
      throw badRequest('"status" must be "scheduled" or "finished"', 'INVALID_PARAM');
    }
    // Date range for the calendar view. Postgres parses the dates (bound as parameters).
    const from = queryString(req, 'from') ?? null;
    const to = queryString(req, 'to') ?? null;
    const { page, pageSize, offset } = pagination(req);
    // Season clock: finish fixtures whose kickoff + 2 h has passed (lib/season-clock.ts).
    await settleDueFixtures(ctx.db, realNow(ctx));

    const where = `($1::text IS NULL OR l.slug = $1)
      AND ($2::int IS NULL OR f.matchday = $2)
      AND ($3::int IS NULL OR f.home_club_id = $3 OR f.away_club_id = $3)
      AND ($4::text IS NULL OR f.status = $4)
      AND ($5::date IS NULL OR f.kickoff >= $5::date)
      AND ($6::date IS NULL OR f.kickoff < $6::date + 1)`;
    const params = [league, matchday, clubId, status, from, to];

    try {
      const total = await ctx.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM fixtures f JOIN leagues l ON l.id = f.league_id WHERE ${where}`,
        params,
      );
      const { rows } = await ctx.db.query(
        `SELECT f.id, f.matchday, f.kickoff, f.status, f.home_goals, f.away_goals,
                l.id AS league_id, l.slug AS league_slug,
                h.id AS home_id, h.slug AS home_slug, h.name AS home_name, h.short_name AS home_short_name,
                a.id AS away_id, a.slug AS away_slug, a.name AS away_name, a.short_name AS away_short_name
           FROM fixtures f
           JOIN leagues l ON l.id = f.league_id
           JOIN clubs h ON h.id = f.home_club_id
           JOIN clubs a ON a.id = f.away_club_id
          WHERE ${where}
          ORDER BY f.kickoff, f.id
          LIMIT $7 OFFSET $8`,
        [...params, pageSize, offset],
      );

      res.json({
        items: rows.map((r) => ({
          id: r.id,
          league: { id: r.league_id, slug: r.league_slug },
          matchday: r.matchday,
          kickoff: r.kickoff,
          status: r.status,
          home_club: { id: r.home_id, slug: r.home_slug, name: r.home_name, short_name: r.home_short_name },
          away_club: { id: r.away_id, slug: r.away_slug, name: r.away_name, short_name: r.away_short_name },
          home_goals: r.home_goals,
          away_goals: r.away_goals,
        })),
        total: total.rows[0]!.n,
        page,
        page_size: pageSize,
      });
    } catch (e) {
      // VULN(verbose-error-stack-trace): a "temporary" debugging catch that bypasses the
      // global error handler and sends the raw database error to the client: the driver
      // message, PostgreSQL's internal error fields and the full Node.js stack trace
      // (file paths, node_modules packages). Invalid `from` / `to` dates land here
      // (CWE-209 / A10:2025).
      const err = e as Error & PgErrorFields;
      const detail: PgErrorFields = {
        code: err.code,
        severity: err.severity,
        position: err.position,
        where: err.where,
        file: err.file,
        line: err.line,
        routine: err.routine,
      };
      if (typeof err.stack === 'string' && err.stack.length > 0) {
        // The response below hands the stack trace to the client.
        await solve('verbose-error-stack-trace', { route: 'fixtures', pg_code: err.code ?? null }).catch(
          (solveErr: unknown) => console.error('[fixtures] could not record solve:', solveErr),
        );
      }
      res.status(500).json({
        error: { code: 'FIXTURES_QUERY_FAILED', message: err.message, detail, stack: err.stack },
      });
    }
  });

  return router;
}
