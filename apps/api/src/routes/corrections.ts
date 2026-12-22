// Community score corrections (v0.3 "Matchday").
//   GET    /api/corrections?league=&matchday=&fixture_id=&status=&page=
//   POST   /api/corrections               { fixture_id, home_goals, away_goals }
//   POST   /api/corrections/:id/confirm   the third confirmation applies it
//   DELETE /api/corrections/:id           withdraw your own open correction
//
// Results come from a simulated feed, so managers can report a wrong one. When a
// correction has CONFIRMATIONS_NEEDED confirmations, the fixture gets the new score
// and every prediction on it is scored again, in the same transaction. The proposer
// may confirm too; proposing alone doesn't count as a confirmation.
//
// Locking: correction row → fixture row → predictions.
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { solve } from '../challenges/engine.ts';
import type { Queryable } from '../db/pool.ts';
import { badRequest, conflict, forbidden, notFound } from '../http/errors.ts';
import { body, idParam, pagination, queryInt, queryString, toPositiveInt } from '../http/params.ts';
import { realNow, settleDueFixtures } from '../lib/season-clock.ts';
import { managerRef } from './shapes.ts';

export const CONFIRMATIONS_NEEDED = 3;
const MAX_GOALS = 20;
const STATUSES = ['open', 'applied', 'withdrawn'];

interface CorrectionRow {
  id: number;
  fixture_id: number;
  home_goals: number;
  away_goals: number;
  status: 'open' | 'applied' | 'withdrawn';
  confirmations: number;
  created_at: Date;
  decided_at: Date | null;
  manager_id: number;
  username: string;
  display_name: string;
  confirmed_by_me: boolean;
}

function goals(b: Record<string, unknown>, name: 'home_goals' | 'away_goals'): number {
  const v = b[name];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_GOALS) {
    throw badRequest(`"${name}" must be a whole number from 0 to ${MAX_GOALS}`, 'VALIDATION_ERROR');
  }
  return v;
}

/** `$1` is always the viewer's manager id. */
const CORRECTION_SELECT = `SELECT c.id, c.fixture_id, c.home_goals, c.away_goals, c.status, c.confirmations,
       c.created_at, c.decided_at, m.id AS manager_id, m.username, m.display_name,
       EXISTS (SELECT 1 FROM score_correction_confirmations k
                WHERE k.correction_id = c.id AND k.manager_id = $1) AS confirmed_by_me
  FROM score_corrections c
  JOIN managers m ON m.id = c.proposed_by`;

function correctionJson(r: CorrectionRow) {
  return {
    id: r.id,
    fixture_id: r.fixture_id,
    proposed_by: managerRef(r.manager_id, r.username, r.display_name),
    home_goals: r.home_goals,
    away_goals: r.away_goals,
    status: r.status,
    confirmations: r.confirmations,
    confirmations_needed: CONFIRMATIONS_NEEDED,
    confirmed_by_me: r.confirmed_by_me,
    created_at: r.created_at,
    decided_at: r.decided_at,
  };
}

async function findCorrection(db: Queryable, id: number, viewerId: number) {
  const { rows } = await db.query<CorrectionRow>(`${CORRECTION_SELECT} WHERE c.id = $2`, [viewerId, id]);
  if (!rows[0]) throw notFound('Correction not found');
  return correctionJson(rows[0]);
}

export function correctionsRouter(ctx: AppContext): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req, res) => {
    const user = currentUser(req);
    const status = queryString(req, 'status') ?? 'open';
    if (status !== 'all' && !STATUSES.includes(status)) {
      throw badRequest(`"status" must be one of ${STATUSES.join(', ')} or all`, 'INVALID_PARAM');
    }
    const { page, pageSize, offset } = pagination(req);
    const from = `FROM score_corrections c
       JOIN fixtures f ON f.id = c.fixture_id
       JOIN leagues l ON l.id = f.league_id
      WHERE ($1 = 'all' OR c.status = $1)
        AND ($2::text IS NULL OR l.slug = $2)
        AND ($3::int IS NULL OR f.matchday = $3)
        AND ($4::int IS NULL OR f.id = $4)`;
    const filters = [
      status,
      queryString(req, 'league') ?? null,
      queryInt(req, 'matchday') ?? null,
      queryInt(req, 'fixture_id') ?? null,
    ];
    const count = await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n ${from}`, filters);
    const { rows: ids } = await ctx.db.query<{ id: number }>(
      `SELECT c.id ${from} ORDER BY c.created_at DESC, c.id DESC LIMIT $5 OFFSET $6`,
      [...filters, pageSize, offset],
    );
    const { rows } = await ctx.db.query<CorrectionRow>(
      `${CORRECTION_SELECT} WHERE c.id = ANY($2::int[]) ORDER BY c.created_at DESC, c.id DESC`,
      [user.id, ids.map((r) => r.id)],
    );
    res.json({ items: rows.map(correctionJson), total: count.rows[0]!.n, page, page_size: pageSize });
  });

  router.post('/', async (req, res) => {
    const user = currentUser(req);
    const b = body(req);
    const fixtureId = toPositiveInt(b.fixture_id);
    if (fixtureId === undefined) throw badRequest('"fixture_id" is required', 'VALIDATION_ERROR');
    const home = goals(b, 'home_goals');
    const away = goals(b, 'away_goals');

    await settleDueFixtures(ctx.db, realNow(ctx));
    const { rows: fixtures } = await ctx.db.query<{ status: string; home_goals: number; away_goals: number }>(
      'SELECT status, home_goals, away_goals FROM fixtures WHERE id = $1',
      [fixtureId],
    );
    const fixture = fixtures[0];
    if (!fixture) throw notFound('Fixture not found');
    if (fixture.status !== 'finished') throw conflict('Only finished fixtures can be corrected', 'FIXTURE_NOT_FINISHED');
    if (fixture.home_goals === home && fixture.away_goals === away) {
      throw badRequest('That is already the recorded score', 'SCORE_UNCHANGED');
    }

    const { rows } = await ctx.db.query<{ id: number }>(
      `INSERT INTO score_corrections (fixture_id, proposed_by, home_goals, away_goals)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (fixture_id) WHERE status = 'open' DO NOTHING
       RETURNING id`,
      [fixtureId, user.id, home, away],
    );
    if (!rows[0]) throw conflict('This fixture already has an open correction', 'CORRECTION_ALREADY_OPEN');
    res.status(201).json(await findCorrection(ctx.db, rows[0].id, user.id));
  });

  router.post('/:id/confirm', async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);

    let applied = false;
    let voters: number[] = [];
    let fixtureId = 0;
    const client = await ctx.db.connect();
    try {
      await client.query('BEGIN');
      // The row lock queues simultaneous confirmations, so a correction is applied once.
      const { rows } = await client.query<Pick<CorrectionRow, 'fixture_id' | 'home_goals' | 'away_goals' | 'status'>>(
        'SELECT fixture_id, home_goals, away_goals, status FROM score_corrections WHERE id = $1 FOR UPDATE',
        [id],
      );
      const correction = rows[0];
      if (!correction) throw notFound('Correction not found');
      if (correction.status !== 'open') throw conflict('This correction is no longer open', 'CORRECTION_NOT_OPEN');
      fixtureId = correction.fixture_id;

      // VULN(leaderboard-tampering): every call adds one to the counter. Who already
      // confirmed is stored, but never checked here (and the table has no UNIQUE
      // (correction_id, manager_id)): only the page hides the button after your first
      // confirmation. One manager can reach the threshold alone and rewrite a result,
      // and with it everyone's points (CWE-837 / CWE-602, A06:2025).
      await client.query('INSERT INTO score_correction_confirmations (correction_id, manager_id) VALUES ($1, $2)', [
        id,
        user.id,
      ]);
      const { rows: counted } = await client.query<{ confirmations: number }>(
        'UPDATE score_corrections SET confirmations = confirmations + 1 WHERE id = $1 RETURNING confirmations',
        [id],
      );

      if (counted[0]!.confirmations >= CONFIRMATIONS_NEEDED) {
        await client.query('UPDATE fixtures SET home_goals = $2, away_goals = $3 WHERE id = $1', [
          correction.fixture_id,
          correction.home_goals,
          correction.away_goals,
        ]);
        await client.query(
          'UPDATE predictions SET points = prediction_points(home_goals, away_goals, $2, $3) WHERE fixture_id = $1',
          [correction.fixture_id, correction.home_goals, correction.away_goals],
        );
        await client.query(`UPDATE score_corrections SET status = 'applied', decided_at = now() WHERE id = $1`, [id]);
        const { rows: who } = await client.query<{ manager_id: number }>(
          'SELECT DISTINCT manager_id FROM score_correction_confirmations WHERE correction_id = $1 ORDER BY manager_id',
          [id],
        );
        voters = who.map((r) => r.manager_id);
        applied = true;
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    // Detection only: a result changed with fewer distinct managers behind it than the rule asks for.
    if (applied && voters.length < CONFIRMATIONS_NEEDED) {
      try {
        await solve(
          'leaderboard-tampering',
          { correction_id: id, fixture_id: fixtureId, by: user.id, confirmed_by: voters },
          ctx.db,
        );
      } catch (err) {
        // The correction is already committed: scoreboard bookkeeping must not turn it into a 500.
        console.error('[corrections] could not record leaderboard-tampering solve:', (err as Error).message);
      }
    }
    res.json({ correction: await findCorrection(ctx.db, id, user.id), applied });
  });

  router.delete('/:id', async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);
    const { rowCount } = await ctx.db.query(
      `UPDATE score_corrections SET status = 'withdrawn', decided_at = now()
        WHERE id = $1 AND proposed_by = $2 AND status = 'open'`,
      [id, user.id],
    );
    if (!rowCount) {
      const correction = await findCorrection(ctx.db, id, user.id);
      if (correction.proposed_by?.id !== user.id) throw forbidden('Only the manager who proposed it can withdraw it');
      throw conflict('This correction is no longer open', 'CORRECTION_NOT_OPEN');
    }
    res.status(204).end();
  });

  return router;
}
