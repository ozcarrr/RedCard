// Helpers for the v0.3 "Matchday" tests (predictions, leaderboard, season clock).
import type { Express } from 'express';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { db } from './helpers.ts';

/** Matchday used by test-only fixtures, so they never mix with the seed's 1–38. */
export const TEST_MATCHDAY = 99;

export interface SeasonMeta {
  anchorMs: number;
  startedMs: number;
  /** season time − real time, in ms */
  offsetMs: number;
}

export async function seasonMeta(): Promise<SeasonMeta> {
  const { rows } = await db().query<{ key: string; value: string }>(
    `SELECT key, value FROM app_meta WHERE key IN ('season_anchor', 'season_started_at')`,
  );
  const get = (k: string) => Date.parse(rows.find((r) => r.key === k)!.value);
  const anchorMs = get('season_anchor');
  const startedMs = get('season_started_at');
  return { anchorMs, startedMs, offsetMs: anchorMs - startedMs };
}

/** The install's secret settle salt (app_meta), which simulatedScore() needs. */
export async function settleSalt(): Promise<string> {
  const { rows } = await db().query<{ value: string }>(`SELECT value FROM app_meta WHERE key = 'settle_salt'`);
  return rows[0]!.value;
}

/**
 * An app whose season clock is controlled by the test: `clock.season` is the
 * season time in ms (initially the current season time) and can be moved.
 */
export function appWithSeasonClock(meta: SeasonMeta): { app: Express; clock: { season: number } } {
  const clock = { season: Date.now() + meta.offsetMs };
  const app = createApp({
    config: loadConfig(process.env),
    serveWeb: false,
    now: () => new Date(clock.season - meta.offsetMs),
  });
  return { app, clock };
}

/** Two clubs of the given league (by slug). */
export async function twoClubs(league = 'premier-league'): Promise<{ leagueId: number; home: number; away: number }> {
  const { rows } = await db().query<{ id: number; league_id: number }>(
    `SELECT c.id, c.league_id FROM clubs c JOIN leagues l ON l.id = c.league_id WHERE l.slug = $1 ORDER BY c.id LIMIT 2`,
    [league],
  );
  return { leagueId: rows[0]!.league_id, home: rows[0]!.id, away: rows[1]!.id };
}

/** Inserts a test-only scheduled fixture (matchday TEST_MATCHDAY) and returns its id. */
export async function insertFixture(kickoffMs: number, league = 'premier-league'): Promise<number> {
  const { leagueId, home, away } = await twoClubs(league);
  const { rows } = await db().query<{ id: number }>(
    `INSERT INTO fixtures (league_id, matchday, kickoff, home_club_id, away_club_id, status)
     VALUES ($1, $2, $3, $4, $5, 'scheduled') RETURNING id`,
    [leagueId, TEST_MATCHDAY, new Date(kickoffMs), home, away],
  );
  return rows[0]!.id;
}

/** Inserts a prediction directly (bypassing the API's kickoff lock). */
export async function insertPrediction(managerId: number, fixtureId: number, home: number, away: number): Promise<void> {
  await db().query(
    'INSERT INTO predictions (manager_id, fixture_id, home_goals, away_goals) VALUES ($1, $2, $3, $4)',
    [managerId, fixtureId, home, away],
  );
}

/** Removes every test-only fixture (their predictions cascade). */
export async function deleteTestFixtures(): Promise<void> {
  await db().query('DELETE FROM fixtures WHERE matchday = $1', [TEST_MATCHDAY]);
}
