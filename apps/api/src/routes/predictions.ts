// Match predictions (v0.3 "Matchday").
//   GET    /api/season                      season clock (public)
//   GET    /api/predictions/me?league=&matchday=
//   PUT    /api/predictions/:fixtureId      { home_goals, away_goals, submitted_at? }; create or update your own
//   DELETE /api/predictions/:fixtureId      only before kickoff
//   GET    /api/fixtures/:id/predictions    everyone's predictions, revealed at kickoff (public)
//
// The kickoff lock is checked inside the same SQL statement that writes. It uses
// the season clock (lib/season-clock.ts), or for PUT the `submitted_at` the page
// sends, so a prediction made in time still counts when a slow connection
// delivers it after kickoff.
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { solve } from '../challenges/engine.ts';
import { badRequest, conflict, forbidden, notFound } from '../http/errors.ts';
import { body, idParam, queryInt, queryString } from '../http/params.ts';
import { realNow, seasonInfo, settleDueFixtures } from '../lib/season-clock.ts';

export const MAX_PREDICTED_GOALS = 20;

/** A goals field of the body: a whole number from 0 to MAX_PREDICTED_GOALS, else 400. */
export function goals(b: Record<string, unknown>, name: 'home_goals' | 'away_goals'): number {
  const v = b[name];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_PREDICTED_GOALS) {
    throw badRequest(`"${name}" must be a whole number from 0 to ${MAX_PREDICTED_GOALS}`, 'VALIDATION_ERROR');
  }
  return v;
}

/** Writes this long after the real kickoff can't be explained by a slow connection (detection only). */
const LATE_WRITE_MS = 5 * 60 * 1000;

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

/** Optional `submitted_at`: the season time at which the manager pressed "Predict". */
function submittedAt(b: Record<string, unknown>): Date | null {
  const v = b.submitted_at;
  if (v === undefined || v === null) return null;
  const at = typeof v === 'string' && ISO_TIMESTAMP.test(v) ? new Date(v) : null;
  if (!at || Number.isNaN(at.getTime())) {
    throw badRequest('"submitted_at" must be an ISO 8601 date and time', 'VALIDATION_ERROR');
  }
  return at;
}

const locked = () => conflict('Predictions for this fixture are closed: it has kicked off', 'PREDICTION_LOCKED');

interface MyPredictionRow {
  id: number;
  home_goals: number;
  away_goals: number;
  points: number | null;
  created_at: Date;
  updated_at: Date;
  fixture_id: number;
  matchday: number;
  kickoff: Date;
  status: string;
  result_home: number | null;
  result_away: number | null;
  locked: boolean;
  league_id: number;
  league_slug: string;
  home_id: number;
  home_slug: string;
  home_name: string;
  home_short_name: string;
  away_id: number;
  away_slug: string;
  away_name: string;
  away_short_name: string;
}

export function seasonRouter(ctx: AppContext): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    const info = await seasonInfo(ctx.db, realNow(ctx));
    res.json({ season_now: info.season_now, anchor: info.anchor });
  });
  return router;
}

export function predictionsRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/me', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const league = queryString(req, 'league') ?? null;
    const matchday = queryInt(req, 'matchday') ?? null;
    const now = realNow(ctx);
    await settleDueFixtures(ctx.db, now);
    const { rows } = await ctx.db.query<MyPredictionRow>(
      `SELECT p.id, p.home_goals, p.away_goals, p.points, p.created_at, p.updated_at,
              f.id AS fixture_id, f.matchday, f.kickoff, f.status,
              f.home_goals AS result_home, f.away_goals AS result_away,
              (f.status <> 'scheduled' OR f.kickoff <= season_now($4::timestamptz)) AS locked,
              l.id AS league_id, l.slug AS league_slug,
              h.id AS home_id, h.slug AS home_slug, h.name AS home_name, h.short_name AS home_short_name,
              a.id AS away_id, a.slug AS away_slug, a.name AS away_name, a.short_name AS away_short_name
         FROM predictions p
         JOIN fixtures f ON f.id = p.fixture_id
         JOIN leagues l ON l.id = f.league_id
         JOIN clubs h ON h.id = f.home_club_id
         JOIN clubs a ON a.id = f.away_club_id
        WHERE p.manager_id = $1
          AND ($2::text IS NULL OR l.slug = $2)
          AND ($3::int IS NULL OR f.matchday = $3)
        ORDER BY f.kickoff, f.id`,
      [user.id, league, matchday, now],
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        fixture: {
          id: r.fixture_id,
          league: { id: r.league_id, slug: r.league_slug },
          matchday: r.matchday,
          kickoff: r.kickoff,
          status: r.status,
          locked: r.locked,
          home_club: { id: r.home_id, slug: r.home_slug, name: r.home_name, short_name: r.home_short_name },
          away_club: { id: r.away_id, slug: r.away_slug, name: r.away_name, short_name: r.away_short_name },
          home_goals: r.result_home,
          away_goals: r.result_away,
        },
        home_goals: r.home_goals,
        away_goals: r.away_goals,
        points: r.points,
        created_at: r.created_at,
        updated_at: r.updated_at,
      })),
      total: rows.length,
    });
  });

  router.put('/:fixtureId', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const fixtureId = idParam(req, 'fixtureId');
    const b = body(req);
    const home = goals(b, 'home_goals');
    const away = goals(b, 'away_goals');

    const submitted = submittedAt(b);
    const now = realNow(ctx);
    await settleDueFixtures(ctx.db, now);

    // The lock is part of the write: no row is inserted or updated unless the
    // prediction was made before kickoff. On a fixture that already has a result
    // it is scored right away; FOR SHARE keeps that result from changing meanwhile.
    // VULN(fixtures-lock-bypass): "before kickoff" is decided by the client's own
    // `submitted_at` whenever it is sent, and it is never compared with the server's
    // season clock. A backdated value reopens any fixture, finished ones included
    // (CWE-807 / CWE-602, A06:2025).
    const { rows } = await ctx.db.query<{
      id: number;
      fixture_id: number;
      home_goals: number;
      away_goals: number;
      points: number | null;
      created_at: Date;
      updated_at: Date;
      inserted: boolean;
    }>(
      `INSERT INTO predictions (manager_id, fixture_id, home_goals, away_goals, points)
       SELECT $1::int, f.id, $3::int, $4::int,
              CASE WHEN f.status = 'finished'
                   THEN prediction_points($3::int, $4::int, f.home_goals, f.away_goals) END
         FROM fixtures f
        WHERE f.id = $2 AND f.kickoff > COALESCE($6::timestamptz, season_now($5::timestamptz))
          FOR SHARE
       ON CONFLICT (manager_id, fixture_id) DO UPDATE
          SET home_goals = EXCLUDED.home_goals, away_goals = EXCLUDED.away_goals,
              points = EXCLUDED.points, updated_at = now()
       RETURNING id, fixture_id, home_goals, away_goals, points, created_at, updated_at, (xmax = 0) AS inserted`,
      [user.id, fixtureId, home, away, now, submitted],
    );
    const row = rows[0];
    if (!row) {
      const exists = await ctx.db.query('SELECT 1 FROM fixtures WHERE id = $1', [fixtureId]);
      if (!exists.rowCount) throw notFound('Fixture not found');
      throw locked();
    }
    if (submitted) {
      // Detection only: the write landed well after the real kickoff (season clock).
      const { rows: late } = await ctx.db.query<{ kickoff: Date; season_now: Date }>(
        `SELECT kickoff, season_now($2::timestamptz) AS season_now FROM fixtures
          WHERE id = $1 AND kickoff + $3 * interval '1 millisecond' < season_now($2::timestamptz)`,
        [fixtureId, now, LATE_WRITE_MS],
      );
      if (late[0]) {
        try {
          await solve('fixtures-lock-bypass', { manager_id: user.id, fixture_id: fixtureId, submitted_at: submitted, ...late[0] }, ctx.db);
        } catch (err) {
          // Scoreboard bookkeeping must never turn a saved prediction into a 500.
          console.error('[predictions] could not record fixtures-lock-bypass solve:', (err as Error).message);
        }
      }
    }
    const { inserted, ...prediction } = row;
    res.status(inserted ? 201 : 200).json(prediction);
  });

  router.delete('/:fixtureId', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const fixtureId = idParam(req, 'fixtureId');
    const deleted = await ctx.db.query(
      `DELETE FROM predictions p
        USING fixtures f
        WHERE p.fixture_id = f.id AND p.manager_id = $1 AND p.fixture_id = $2
          AND f.status = 'scheduled' AND f.kickoff > season_now($3::timestamptz)`,
      [user.id, fixtureId, realNow(ctx)],
    );
    if (!deleted.rowCount) {
      const mine = await ctx.db.query('SELECT 1 FROM predictions WHERE manager_id = $1 AND fixture_id = $2', [
        user.id,
        fixtureId,
      ]);
      if (!mine.rowCount) throw notFound('You have no prediction for this fixture');
      throw locked();
    }
    res.status(204).end();
  });

  return router;
}

/** Mounted on /api/fixtures next to fixturesRouter: GET /:id/predictions. */
export function fixturePredictionsRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/:id/predictions', async (req, res) => {
    const fixtureId = idParam(req);
    const now = realNow(ctx);
    await settleDueFixtures(ctx.db, now);
    const { rows: fixtures } = await ctx.db.query<{
      id: number;
      kickoff: Date;
      status: string;
      home_goals: number | null;
      away_goals: number | null;
      revealed: boolean;
    }>(
      `SELECT id, kickoff, status, home_goals, away_goals,
              (status <> 'scheduled' OR kickoff <= season_now($2::timestamptz)) AS revealed
         FROM fixtures WHERE id = $1`,
      [fixtureId, now],
    );
    const fixture = fixtures[0];
    if (!fixture) throw notFound('Fixture not found');
    if (!fixture.revealed) {
      throw forbidden("Other managers' predictions are revealed at kickoff", 'PREDICTIONS_HIDDEN');
    }
    const { rows } = await ctx.db.query<{
      id: number;
      manager_id: number;
      username: string;
      display_name: string;
      home_goals: number;
      away_goals: number;
      points: number | null;
    }>(
      `SELECT p.id, m.id AS manager_id, m.username, m.display_name, p.home_goals, p.away_goals, p.points
         FROM predictions p
         JOIN managers m ON m.id = p.manager_id
        WHERE p.fixture_id = $1
        ORDER BY p.points DESC NULLS LAST, m.id`,
      [fixtureId],
    );
    const { revealed: _revealed, ...fixtureJson } = fixture;
    res.json({
      fixture: fixtureJson,
      items: rows.map((r) => ({
        id: r.id,
        manager: { id: r.manager_id, username: r.username, display_name: r.display_name },
        home_goals: r.home_goals,
        away_goals: r.away_goals,
        points: r.points,
      })),
      total: rows.length,
    });
  });

  return router;
}
