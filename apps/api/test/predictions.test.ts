// v0.3 "Matchday": season clock, match predictions, kickoff lock, lazy settling and scoring.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { settleDueFixtures, simulatedScore, SETTLE_AFTER_MS } from '../src/lib/season-clock.ts';
import { SEED_DATA_DIR } from '../src/paths.ts';
import { bearer, db, registerManager, type Session } from './helpers.ts';
import {
  TEST_MATCHDAY,
  appWithSeasonClock,
  deleteTestFixtures,
  insertFixture,
  insertPrediction,
  seasonMeta,
  settleSalt,
  type SeasonMeta,
} from './matchday-helpers.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;

let meta: SeasonMeta;
let salt: string;
let app: Express;
let clock: { season: number };
let alice: Session;
let bob: Session;

beforeAll(async () => {
  meta = await seasonMeta();
  salt = await settleSalt();
  ({ app, clock } = appWithSeasonClock(meta));
  alice = await registerManager(app, { prefix: 'pred_a' });
  bob = await registerManager(app, { prefix: 'pred_b' });
});

afterAll(async () => {
  await deleteTestFixtures();
});

function put(fixtureId: number | string, session: Session, payload: unknown) {
  return request(app).put(`/api/predictions/${fixtureId}`).set(bearer(session.token)).send(payload as object);
}

describe('season clock', () => {
  it('anchors the seeding moment to the seed anchor date from meta.json', async () => {
    const seedMeta = JSON.parse(readFileSync(path.join(SEED_DATA_DIR, 'meta.json'), 'utf8')) as { season_anchor: string };
    expect(meta.anchorMs).toBe(Date.parse(seedMeta.season_anchor));
    // The test database was seeded by global-setup a moment ago.
    expect(Date.now() - meta.startedMs).toBeGreaterThanOrEqual(0);
    expect(Date.now() - meta.startedMs).toBeLessThan(6 * HOUR);
  });

  it('GET /api/season = real time shifted by (anchor − seeding time)', async () => {
    const realStart = meta.startedMs;
    const at = (realMs: number) => request(appWithSeasonClockAtReal(realMs)).get('/api/season');

    const r0 = await at(realStart);
    expect(r0.status).toBe(200);
    expect(Date.parse(r0.body.season_now)).toBe(meta.anchorMs);
    expect(Date.parse(r0.body.anchor)).toBe(meta.anchorMs);

    const r1 = await at(realStart + 90 * MIN);
    expect(Date.parse(r1.body.season_now)).toBe(meta.anchorMs + 90 * MIN);
    // Only the clock: the secret settle salt is never exposed.
    expect(Object.keys(r1.body).sort()).toEqual(['anchor', 'season_now']);
    expect(JSON.stringify(r1.body)).not.toContain(salt);

    // The default (system) clock is close to the anchor right after seeding.
    const live = await request(app).get('/api/season');
    expect(Math.abs(Date.parse(live.body.season_now) - clock.season)).toBeLessThan(5 * MIN);
  });
});

/** An app pinned to one real instant. */
function appWithSeasonClockAtReal(realMs: number): Express {
  const { app: a, clock: c } = appWithSeasonClock(meta);
  c.season = realMs + meta.offsetMs;
  return a;
}

describe('PUT /api/predictions/:fixtureId', () => {
  let fixtureId: number;
  let kickoff: number;

  beforeAll(async () => {
    clock.season = Date.now() + meta.offsetMs;
    kickoff = clock.season + 20 * MIN;
    fixtureId = await insertFixture(kickoff);
  });

  it('requires a login', async () => {
    const res = await request(app).put(`/api/predictions/${fixtureId}`).send({ home_goals: 1, away_goals: 0 });
    expect(res.status).toBe(401);
  });

  it('creates (201) and then updates (200) your own prediction', async () => {
    const created = await put(fixtureId, alice, { home_goals: 2, away_goals: 1 });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ fixture_id: fixtureId, home_goals: 2, away_goals: 1, points: null });

    const updated = await put(fixtureId, alice, { home_goals: 0, away_goals: 0 });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ id: created.body.id, home_goals: 0, away_goals: 0 });

    const mine = await request(app)
      .get(`/api/predictions/me?league=premier-league&matchday=${TEST_MATCHDAY}`)
      .set(bearer(alice.token));
    expect(mine.status).toBe(200);
    expect(mine.body.total).toBe(1);
    expect(mine.body.items[0]).toMatchObject({
      home_goals: 0,
      away_goals: 0,
      points: null,
      fixture: { id: fixtureId, status: 'scheduled', locked: false, matchday: TEST_MATCHDAY },
    });
  });

  it.each([
    ['strings', { home_goals: '1', away_goals: 0 }],
    ['decimals', { home_goals: 1.5, away_goals: 0 }],
    ['negative', { home_goals: -1, away_goals: 0 }],
    ['too many', { home_goals: 21, away_goals: 0 }],
    ['missing', { home_goals: 1 }],
    ['null', { home_goals: null, away_goals: 1 }],
    ['boolean', { home_goals: true, away_goals: 1 }],
    ['not an object', [1, 2]],
  ])('rejects invalid goals (%s) with 400', async (_name, payload) => {
    const res = await put(fixtureId, alice, payload);
    expect(res.status).toBe(400);
  });

  it('accepts the bounds 0 and 20', async () => {
    const res = await put(fixtureId, bob, { home_goals: 20, away_goals: 0 });
    expect(res.status).toBe(201);
  });

  it('404s unknown or malformed fixtures', async () => {
    expect((await put(999_999, alice, { home_goals: 1, away_goals: 1 })).status).toBe(404);
    expect((await put('abc', alice, { home_goals: 1, away_goals: 1 })).status).toBe(404);
    expect((await put('2147483648', alice, { home_goals: 1, away_goals: 1 })).status).toBe(404);
  });

  it('only ever writes your own prediction', async () => {
    const before = await db().query(
      'SELECT manager_id, home_goals, away_goals FROM predictions WHERE fixture_id = $1 ORDER BY manager_id',
      [fixtureId],
    );
    // Bob edits "the" prediction for this fixture: it is his own row that changes.
    expect((await put(fixtureId, bob, { home_goals: 3, away_goals: 3 })).status).toBe(200);
    const { rows } = await db().query<{ manager_id: number; home_goals: number; away_goals: number }>(
      'SELECT manager_id, home_goals, away_goals FROM predictions WHERE fixture_id = $1 ORDER BY manager_id',
      [fixtureId],
    );
    expect(rows).toHaveLength(before.rowCount!);
    expect(rows.find((r) => r.manager_id === alice.manager.id)).toMatchObject({ home_goals: 0, away_goals: 0 });
    expect(rows.find((r) => r.manager_id === bob.manager.id)).toMatchObject({ home_goals: 3, away_goals: 3 });
    // A body can't redirect the write to someone else.
    const res = await put(fixtureId, bob, { home_goals: 1, away_goals: 1, manager_id: alice.manager.id });
    expect(res.status).toBe(200);
    const aliceRow = await db().query('SELECT home_goals FROM predictions WHERE fixture_id = $1 AND manager_id = $2', [
      fixtureId,
      alice.manager.id,
    ]);
    expect(aliceRow.rows[0].home_goals).toBe(0);
  });

  it("hides other managers' predictions until kickoff", async () => {
    const res = await request(app).get(`/api/fixtures/${fixtureId}/predictions`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PREDICTIONS_HIDDEN');
  });

  it('locks at kickoff: 1 ms before is accepted, at and just after kickoff is 409', async () => {
    clock.season = kickoff - 1;
    expect((await put(fixtureId, alice, { home_goals: 1, away_goals: 0 })).status).toBe(200);

    clock.season = kickoff;
    const atKickoff = await put(fixtureId, alice, { home_goals: 5, away_goals: 5 });
    expect(atKickoff.status).toBe(409);
    expect(atKickoff.body.error.code).toBe('PREDICTION_LOCKED');

    clock.season = kickoff + 1;
    const justAfter = await put(fixtureId, alice, { home_goals: 5, away_goals: 5 });
    expect(justAfter.status).toBe(409);
    expect(justAfter.body.error.code).toBe('PREDICTION_LOCKED');
    // Nor can a new manager join in after kickoff.
    const late = await registerManager(app, { prefix: 'pred_late' });
    expect((await put(fixtureId, late, { home_goals: 1, away_goals: 1 })).status).toBe(409);

    const stored = await db().query('SELECT home_goals, away_goals FROM predictions WHERE fixture_id = $1 AND manager_id = $2', [
      fixtureId,
      alice.manager.id,
    ]);
    expect(stored.rows[0]).toEqual({ home_goals: 1, away_goals: 0 });

    const mine = await request(app)
      .get(`/api/predictions/me?matchday=${TEST_MATCHDAY}`)
      .set(bearer(alice.token));
    expect(mine.body.items[0].fixture.locked).toBe(true);
  });

  it('cannot delete after kickoff', async () => {
    clock.season = kickoff + 1;
    const res = await request(app).delete(`/api/predictions/${fixtureId}`).set(bearer(alice.token));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PREDICTION_LOCKED');
  });

  it("reveals everyone's predictions after kickoff, without private data", async () => {
    clock.season = kickoff + 1;
    const res = await request(app).get(`/api/fixtures/${fixtureId}/predictions`);
    expect(res.status).toBe(200);
    expect(res.body.fixture).toMatchObject({ id: fixtureId, status: 'scheduled' });
    const ids = res.body.items.map((i: { manager: { id: number } }) => i.manager.id).sort();
    expect(ids).toEqual([alice.manager.id, bob.manager.id].sort());
    for (const item of res.body.items) {
      expect(Object.keys(item.manager).sort()).toEqual(['display_name', 'id', 'username']);
    }
    expect(JSON.stringify(res.body)).not.toContain('@');
  });

  it('rejects predictions on finished fixtures', async () => {
    const { rows } = await db().query<{ id: number }>(
      `SELECT id FROM fixtures WHERE status = 'finished' ORDER BY id LIMIT 1`,
    );
    const res = await put(rows[0]!.id, alice, { home_goals: 1, away_goals: 1 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PREDICTION_LOCKED');
    expect((await request(app).get(`/api/fixtures/${rows[0]!.id}/predictions`)).status).toBe(200);
  });
});

describe('DELETE /api/predictions/:fixtureId', () => {
  it('removes your own prediction before kickoff; 404 when you have none', async () => {
    clock.season = Date.now() + meta.offsetMs;
    const fixtureId = await insertFixture(clock.season + 15 * MIN);
    expect((await put(fixtureId, alice, { home_goals: 1, away_goals: 2 })).status).toBe(201);
    expect((await put(fixtureId, bob, { home_goals: 2, away_goals: 2 })).status).toBe(201);

    // Bob deleting removes Bob's row only.
    expect((await request(app).delete(`/api/predictions/${fixtureId}`).set(bearer(bob.token))).status).toBe(204);
    expect((await request(app).delete(`/api/predictions/${fixtureId}`).set(bearer(bob.token))).status).toBe(404);
    const { rows } = await db().query<{ manager_id: number }>('SELECT manager_id FROM predictions WHERE fixture_id = $1', [
      fixtureId,
    ]);
    expect(rows.map((r) => r.manager_id)).toEqual([alice.manager.id]);
    expect((await request(app).delete(`/api/predictions/${fixtureId}`)).status).toBe(401);
  });
});

describe('settling and scoring', () => {
  it('prediction_points: exact 3, outcome 1, otherwise 0', async () => {
    const cases: [number, number, number, number, number][] = [
      [2, 1, 2, 1, 3],
      [0, 0, 0, 0, 3],
      [3, 1, 2, 0, 1],
      [1, 1, 2, 2, 1],
      [0, 2, 1, 3, 1],
      [2, 1, 1, 1, 0],
      [0, 0, 1, 0, 0],
      [1, 2, 2, 1, 0],
    ];
    for (const [ph, pa, h, a, expected] of cases) {
      const { rows } = await db().query<{ p: number }>('SELECT prediction_points($1, $2, $3, $4) AS p', [ph, pa, h, a]);
      expect(rows[0]!.p, `${ph}-${pa} vs ${h}-${a}`).toBe(expected);
    }
  });

  it('settles a due fixture on read with the deterministic score and awards points', async () => {
    clock.season = Date.now() + meta.offsetMs;
    const fixtureId = await insertFixture(clock.season - SETTLE_AFTER_MS - MIN);
    const score = simulatedScore(fixtureId, salt);
    expect(simulatedScore(fixtureId, salt)).toEqual(score); // deterministic
    const outcome = Math.sign(score.home_goals - score.away_goals);
    // exact; right outcome with a different score; wrong outcome
    const sameOutcome =
      outcome > 0
        ? [score.home_goals + 1, score.away_goals]
        : outcome < 0
          ? [score.home_goals, score.away_goals + 1]
          : [score.home_goals + 1, score.away_goals + 1];
    const wrong = outcome === 0 ? [score.home_goals + 1, score.away_goals] : [score.away_goals, score.home_goals];
    const carol = await registerManager(app, { prefix: 'pred_c' });
    await insertPrediction(alice.manager.id, fixtureId, score.home_goals, score.away_goals);
    await insertPrediction(bob.manager.id, fixtureId, sameOutcome[0]!, sameOutcome[1]!);
    await insertPrediction(carol.manager.id, fixtureId, wrong[0]!, wrong[1]!);

    const res = await request(app).get(`/api/fixtures?league=premier-league&matchday=${TEST_MATCHDAY}&status=finished`);
    expect(res.status).toBe(200);
    const settled = res.body.items.find((f: { id: number }) => f.id === fixtureId);
    expect(settled).toMatchObject({ status: 'finished', ...score });

    const { rows } = await db().query<{ manager_id: number; points: number }>(
      'SELECT manager_id, points FROM predictions WHERE fixture_id = $1',
      [fixtureId],
    );
    const points = Object.fromEntries(rows.map((r) => [r.manager_id, r.points]));
    expect(points).toEqual({ [alice.manager.id]: 3, [bob.manager.id]: 1, [carol.manager.id]: 0 });

    const mine = await request(app).get(`/api/predictions/me?matchday=${TEST_MATCHDAY}`).set(bearer(alice.token));
    const item = mine.body.items.find((i: { fixture: { id: number } }) => i.fixture.id === fixtureId);
    expect(item).toMatchObject({ points: 3, fixture: { status: 'finished', locked: true, ...score } });
  });

  it('derives settled scores from the secret per-install salt, not just the fixture id', () => {
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    const ids = Array.from({ length: 40 }, (_, i) => 1000 + i);
    const scores = (s: string) => ids.map((id) => simulatedScore(id, s));
    // Deterministic for a given salt...
    expect(scores(salt)).toEqual(scores(salt));
    // ...and a different salt gives a different set of results.
    expect(scores('0'.repeat(32))).not.toEqual(scores(salt));
    expect(scores('a'.repeat(32))).not.toEqual(scores('b'.repeat(32)));
  });

  it('leaves fixtures alone until kickoff + 2 hours', async () => {
    clock.season = Date.now() + meta.offsetMs;
    const kickoff = clock.season - SETTLE_AFTER_MS + 10 * MIN;
    const fixtureId = await insertFixture(kickoff);
    await request(app).get('/api/fixtures?status=scheduled');
    const status = async () =>
      (await db().query<{ status: string }>('SELECT status FROM fixtures WHERE id = $1', [fixtureId])).rows[0]!.status;
    expect(await status()).toBe('scheduled');
    clock.season = kickoff + SETTLE_AFTER_MS;
    await request(app).get(`/api/leaderboard`);
    expect(await status()).toBe('finished');
  });

  it('is idempotent, also when two settles run at the same time', async () => {
    const realNow = new Date();
    const seasonNowMs = realNow.getTime() + meta.offsetMs;
    const ids = [
      await insertFixture(seasonNowMs - SETTLE_AFTER_MS - 3 * MIN),
      await insertFixture(seasonNowMs - SETTLE_AFTER_MS - 2 * MIN),
      await insertFixture(seasonNowMs - SETTLE_AFTER_MS - 1 * MIN),
    ].sort((a, b) => a - b);
    for (const id of ids) await insertPrediction(alice.manager.id, id, 1, 0);

    const [a, b] = await Promise.all([settleDueFixtures(db(), realNow), settleDueFixtures(db(), realNow)]);
    const all = [...a, ...b].filter((id) => ids.includes(id)).sort((x, y) => x - y);
    expect(all).toEqual(ids); // each fixture settled exactly once
    expect(a.filter((id) => b.includes(id))).toEqual([]);

    const snapshot = async () =>
      (
        await db().query(
          `SELECT f.id, f.status, f.home_goals, f.away_goals, p.points
             FROM fixtures f JOIN predictions p ON p.fixture_id = f.id
            WHERE f.id = ANY($1::int[]) ORDER BY f.id`,
          [ids],
        )
      ).rows;
    const first = await snapshot();
    for (const row of first) {
      expect(row.status).toBe('finished');
      expect({ home_goals: row.home_goals, away_goals: row.away_goals }).toEqual(simulatedScore(row.id, salt));
      expect(row.points).not.toBeNull();
    }
    expect(await settleDueFixtures(db(), realNow)).toEqual([]);
    const again = await Promise.all([settleDueFixtures(db(), realNow), settleDueFixtures(db(), realNow)]);
    expect(again.flat()).toEqual([]);
    expect(await snapshot()).toEqual(first);
  });
});
