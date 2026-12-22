// v0.3 "Matchday": GET /api/leaderboard ranking, scopes, sort allow-list and pagination.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SETTLE_AFTER_MS, simulatedScore } from '../src/lib/season-clock.ts';
import { db, registerManager, SEED_MANAGERS } from './helpers.ts';
import {
  TEST_MATCHDAY,
  appWithSeasonClock,
  deleteTestFixtures,
  insertFixture,
  insertPrediction,
  seasonMeta,
  settleSalt,
} from './matchday-helpers.ts';

const MIN = 60_000;

interface Row {
  rank: number;
  manager_id: number;
  username: string;
  display_name: string;
  points: number;
  exact: number;
  played: number;
}

let app: Express;

beforeAll(async () => {
  ({ app } = appWithSeasonClock(await seasonMeta()));
});

afterAll(async () => {
  await deleteTestFixtures();
});

/** Expected totals straight from the predictions table. */
async function expectedTotals(where = 'TRUE', params: unknown[] = []): Promise<Map<number, Omit<Row, 'rank' | 'username' | 'display_name'>>> {
  const { rows } = await db().query<{ manager_id: number; points: number }>(
    `SELECT p.manager_id, p.points FROM predictions p
       JOIN fixtures f ON f.id = p.fixture_id JOIN leagues l ON l.id = f.league_id
      WHERE p.points IS NOT NULL AND ${where}`,
    params,
  );
  const totals = new Map<number, { manager_id: number; points: number; exact: number; played: number }>();
  for (const r of rows) {
    const t = totals.get(r.manager_id) ?? { manager_id: r.manager_id, points: 0, exact: 0, played: 0 };
    t.points += r.points;
    t.exact += r.points === 3 ? 1 : 0;
    t.played += 1;
    totals.set(r.manager_id, t);
  }
  return totals;
}

describe('GET /api/leaderboard', () => {
  it('ranks the seed managers by points, then exact scores, then id', async () => {
    const res = await request(app).get('/api/leaderboard?page_size=100');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ scope: 'overall', sort: 'points', page: 1, page_size: 100 });
    const items = res.body.items as Row[];
    expect(res.body.total).toBe(items.length);

    // Every seed manager (not the admin) has scored seed predictions.
    const seedManagerIds = SEED_MANAGERS.filter((m) => m.role === 'manager').map((m) => m.id);
    for (const id of seedManagerIds) expect(items.some((r) => r.manager_id === id)).toBe(true);

    const expected = [...(await expectedTotals()).values()].sort(
      (a, b) => b.points - a.points || b.exact - a.exact || a.manager_id - b.manager_id,
    );
    expect(items.map((r) => r.manager_id)).toEqual(expected.map((e) => e.manager_id));
    items.forEach((r, i) => {
      expect(r.rank).toBe(i + 1);
      expect(r).toMatchObject(expected[i]!);
      expect(Object.keys(r).sort()).toEqual(['display_name', 'exact', 'manager_id', 'played', 'points', 'rank', 'username']);
    });
    expect(JSON.stringify(res.body)).not.toMatch(/email|password|budget|@/);
  });

  it('sorts by the allow-listed keys exact and played', async () => {
    const exact = (await request(app).get('/api/leaderboard?sort=exact&page_size=100')).body.items as Row[];
    for (let i = 1; i < exact.length; i++) {
      const [a, b] = [exact[i - 1]!, exact[i]!];
      expect(a.exact > b.exact || (a.exact === b.exact && (a.points > b.points || (a.points === b.points && a.manager_id < b.manager_id)))).toBe(true);
    }
    const played = (await request(app).get('/api/leaderboard?sort=played&page_size=100')).body.items as Row[];
    for (let i = 1; i < played.length; i++) {
      const [a, b] = [played[i - 1]!, played[i]!];
      expect(a.played >= b.played).toBe(true);
    }
    expect(played.map((r) => r.rank)).toEqual(played.map((_, i) => i + 1));
  });

  it.each(['name', 'points desc', 'points; SELECT 1', '(SELECT 1)', 'toString', '__proto__', 'constructor'])(
    'rejects sort=%j with 400',
    async (sort) => {
      const res = await request(app).get('/api/leaderboard').query({ sort });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_PARAM');
    },
  );

  it('validates scope, league and matchday', async () => {
    expect((await request(app).get('/api/leaderboard?scope=world')).status).toBe(400);
    expect((await request(app).get('/api/leaderboard?scope=league')).status).toBe(400);
    expect((await request(app).get('/api/leaderboard?scope=overall&league=premier-league')).status).toBe(400);
    expect((await request(app).get('/api/leaderboard?matchday=x')).status).toBe(400);
    const unknown = await request(app).get('/api/leaderboard?league=no-such-league');
    expect(unknown.status).toBe(200);
    expect(unknown.body).toMatchObject({ scope: 'league', items: [], total: 0 });
  });

  it('scopes to a league and a matchday', async () => {
    const res = await request(app).get('/api/leaderboard?scope=league&league=primera-division&matchday=1&page_size=100');
    expect(res.status).toBe(200);
    const expected = await expectedTotals('l.slug = $1 AND f.matchday = $2', ['primera-division', 1]);
    expect(res.body.total).toBe(expected.size);
    for (const r of res.body.items as Row[]) expect(r).toMatchObject(expected.get(r.manager_id)!);
  });

  it('paginates with stable ranks', async () => {
    const all = (await request(app).get('/api/leaderboard?page_size=100')).body;
    const page2 = (await request(app).get('/api/leaderboard?page=2&page_size=5')).body;
    expect(page2).toMatchObject({ page: 2, page_size: 5, total: all.total });
    expect(page2.items).toEqual(all.items.slice(5, 10));
    const beyond = (await request(app).get('/api/leaderboard?page=50&page_size=5')).body;
    expect(beyond).toMatchObject({ items: [], total: all.total });
  });

  it('breaks ties on exact scores, then manager id, and includes newly settled fixtures', async () => {
    // Three fresh managers on two test fixtures that are already due to settle.
    const seasonNow = Date.now() + (await seasonMeta()).offsetMs;
    const f1 = await insertFixture(seasonNow - SETTLE_AFTER_MS - 5 * MIN);
    const f2 = await insertFixture(seasonNow - SETTLE_AFTER_MS - 4 * MIN);
    const salt = await settleSalt();
    const s1 = simulatedScore(f1, salt);
    const s2 = simulatedScore(f2, salt);
    const outcomeOnly = (s: { home_goals: number; away_goals: number }): [number, number] => {
      const o = Math.sign(s.home_goals - s.away_goals);
      return o > 0 ? [s.home_goals + 1, s.away_goals] : o < 0 ? [s.home_goals, s.away_goals + 1] : [s.home_goals + 1, s.away_goals + 1];
    };
    const wrong = (s: { home_goals: number; away_goals: number }): [number, number] =>
      s.home_goals === s.away_goals ? [s.home_goals + 1, s.away_goals] : [s.away_goals, s.home_goals];

    const x = await registerManager(app, { prefix: 'lb_x' }); // 1 + 1 = 2 points, 0 exact
    const y = await registerManager(app, { prefix: 'lb_y' }); // 3 + 0 = 3 points, 1 exact
    const z = await registerManager(app, { prefix: 'lb_z' }); // 1 + 1 = 2 points, 0 exact (higher id than x)
    await insertPrediction(x.manager.id, f1, ...outcomeOnly(s1));
    await insertPrediction(x.manager.id, f2, ...outcomeOnly(s2));
    await insertPrediction(y.manager.id, f1, s1.home_goals, s1.away_goals);
    await insertPrediction(y.manager.id, f2, ...wrong(s2));
    await insertPrediction(z.manager.id, f1, ...outcomeOnly(s1));
    await insertPrediction(z.manager.id, f2, ...outcomeOnly(s2));

    const res = await request(app).get(`/api/leaderboard?league=premier-league&matchday=${TEST_MATCHDAY}`);
    expect(res.status).toBe(200);
    const mine = (res.body.items as Row[]).filter((r) => [x, y, z].some((m) => m.manager.id === r.manager_id));
    expect(mine.map((r) => [r.manager_id, r.points, r.exact, r.played])).toEqual([
      [y.manager.id, 3, 1, 2],
      [x.manager.id, 2, 0, 2],
      [z.manager.id, 2, 0, 2],
    ]);
    expect(mine[0]!.rank).toBeLessThan(mine[1]!.rank);
    expect(mine[1]!.rank).toBeLessThan(mine[2]!.rank);
    expect(mine[0]).toMatchObject({ username: y.username, display_name: expect.any(String) });

    // By "exact" the 1-exact manager still leads; by "played" all three tie and fall back to points/exact/id.
    const played = (await request(app).get(`/api/leaderboard?league=premier-league&matchday=${TEST_MATCHDAY}&sort=played`))
      .body.items as Row[];
    expect(played.filter((r) => [x, y, z].some((m) => m.manager.id === r.manager_id)).map((r) => r.manager_id)).toEqual([
      y.manager.id,
      x.manager.id,
      z.manager.id,
    ]);
  });
});
