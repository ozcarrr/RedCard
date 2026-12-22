// Season clock and lazy fixture settling (v0.3 "Matchday").
//
// The seed season is fixed in time (kickoffs 2026-08-14 … 2027-05-02, results up
// to 2026-12-19), but RedCard! may be installed at any time. The app therefore
// runs on a "season now": the moment the database was seeded maps to the seed's
// anchor date (packages/seed/data/meta.json `season_anchor`), and from there the
// season clock ticks in real time:
//
//   season_now = real_now + (season_anchor - season_started_at)
//
// Both values live in the `app_meta` table (written by load-seed.ts, so
// `db:reset` re-anchors) and the conversion is the SQL function `season_now()`
// (migration 004), so routes can enforce time rules inside a single statement.
//
// Fixtures have no live data source: once a scheduled fixture's kickoff + 2 hours
// has passed in season time it is "settled" with a deterministic score derived
// from its id and a per-install secret salt (app_meta `settle_salt`, rewritten by
// every seed load), using the seed package's PRNG, and the predictions on it get
// points. Without the salt the results would be computable from the public source
// before kickoff. The salt never leaves the database (GET /api/season does not
// return it).
import { createHmac } from 'node:crypto';
import type { Queryable } from '../db/pool.ts';
import { makeRng } from '../../../../packages/seed/src/lib/prng.ts';

/** Source of real time. Injectable (AppOptions.now) so tests can move the clock. */
export type Clock = () => Date;

export const systemClock: Clock = () => new Date();

/** Real time from an app context's clock (AppOptions.now), or the system clock. */
export function realNow(ctx: { now?: Clock }): Date {
  return (ctx.now ?? systemClock)();
}

/** Used when the seed's meta.json has no `season_anchor`. */
export const DEFAULT_SEASON_ANCHOR = '2026-12-20T12:00:00.000Z';

/** A fixture is settled this long after its kickoff (season time). */
export const SETTLE_AFTER_MS = 2 * 60 * 60 * 1000;

/** The seed generator's PRNG seed (packages/seed/data/meta.json `prng_seed`). */
const SEED_PRNG_SEED = 2026;

export interface SeasonInfo {
  /** Current season time. */
  season_now: Date;
  /** Seed anchor date that the install moment maps to. */
  anchor: Date;
}

/** Season time for the given real time, plus the anchor, read from app_meta. */
export async function seasonInfo(db: Queryable, realNow: Date): Promise<SeasonInfo> {
  const { rows } = await db.query<{ season_now: Date; anchor: Date | null }>(
    `SELECT season_now($1::timestamptz) AS season_now,
            (SELECT value::timestamptz FROM app_meta WHERE key = 'season_anchor') AS anchor`,
    [realNow],
  );
  const row = rows[0]!;
  return { season_now: row.season_now, anchor: row.anchor ?? new Date(DEFAULT_SEASON_ANCHOR) };
}

export async function seasonNow(db: Queryable, realNow: Date): Promise<Date> {
  return (await seasonInfo(db, realNow)).season_now;
}

/**
 * Deterministic final score for a fixture that is settled by the season clock.
 * Same PRNG and goal model as the seed generator (packages/seed/src/generate.ts),
 * one independent stream per (install salt, fixture id).
 *
 * The stream name is HMAC-SHA256(salt, fixture id) rather than the salt itself:
 * makeRng hashes stream names with 32-bit FNV-1a, whose state after a shared
 * `settle:<salt>:` prefix could be brute-forced from a few settled results and
 * then used to predict every later fixture. With the HMAC each fixture's PRNG
 * seed is independent, so recovering one reveals nothing about the others.
 */
export function simulatedScore(fixtureId: number, salt: string): { home_goals: number; away_goals: number } {
  const key = createHmac('sha256', salt).update(String(fixtureId)).digest('hex');
  const rng = makeRng(SEED_PRNG_SEED, `settle:${key}`);
  return { home_goals: Math.min(7, rng.poisson(1.45)), away_goals: Math.min(7, rng.poisson(1.1)) };
}

/**
 * Settles every scheduled fixture whose season kickoff + 2 h has passed and
 * scores the predictions on them. Returns the ids settled by this call.
 *
 * Idempotent and safe to run concurrently: the single UPDATE only touches rows
 * that are still `scheduled` and due. When two requests race, the second one
 * waits for the first one's row locks, re-checks the WHERE clause, finds the
 * fixtures already finished and settles (and scores) nothing.
 */
export async function settleDueFixtures(db: Queryable, realNow: Date): Promise<number[]> {
  // The salt is read with the due fixtures (not cached): db:reset rewrites it.
  const { rows: due } = await db.query<{ id: number; salt: string | null }>(
    `SELECT id, (SELECT value FROM app_meta WHERE key = 'settle_salt') AS salt FROM fixtures
      WHERE status = 'scheduled' AND kickoff <= season_now($1::timestamptz) - $2 * interval '1 millisecond'
      ORDER BY id`,
    [realNow, SETTLE_AFTER_MS],
  );
  if (due.length === 0) return [];
  const salt = due[0]!.salt;
  if (!salt) throw new Error('app_meta settle_salt is missing: run the migrations (004) or db:reset');

  const ids = due.map((r) => r.id);
  const scores = ids.map((id) => simulatedScore(id, salt));
  const { rows } = await db.query<{ id: number }>(
    `WITH settled AS (
       UPDATE fixtures f
          SET status = 'finished', home_goals = s.home_goals, away_goals = s.away_goals
         FROM unnest($1::int[], $2::int[], $3::int[]) AS s(id, home_goals, away_goals)
        WHERE f.id = s.id
          AND f.status = 'scheduled'
          AND f.kickoff <= season_now($4::timestamptz) - $5 * interval '1 millisecond'
       RETURNING f.id, f.home_goals, f.away_goals
     ), scored AS (
       UPDATE predictions p
          SET points = prediction_points(p.home_goals, p.away_goals, s.home_goals, s.away_goals)
         FROM settled s
        WHERE p.fixture_id = s.id
     )
     SELECT id FROM settled ORDER BY id`,
    [ids, scores.map((s) => s.home_goals), scores.map((s) => s.away_goals), realNow, SETTLE_AFTER_MS],
  );
  return rows.map((r) => r.id);
}
