// Community score corrections: /api/corrections (validation, access, honest use, concurrency).
// The missing "one confirmation per manager" rule is test/exploits/leaderboard-tampering.test.ts.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bearer, db, getChallenge, makeApp, registerManager, resetChallenge, type Session } from './helpers.ts';
import { deleteTestFixtures, insertFixture, insertPrediction } from './matchday-helpers.ts';

const app = makeApp();
const CHALLENGE = 'leaderboard-tampering';
let managers: Session[];

/** A test-only finished fixture (1–0); removed by deleteTestFixtures(). */
async function finishedFixture(): Promise<number> {
  const id = await insertFixture(Date.parse('2026-12-01T15:00:00Z'));
  await db().query(`UPDATE fixtures SET status = 'finished', home_goals = 1, away_goals = 0 WHERE id = $1`, [id]);
  return id;
}
const propose = (m: Session, payload: unknown) =>
  request(app).post('/api/corrections').set(bearer(m.token)).send(payload as object);
const confirm = (m: Session, id: number) => request(app).post(`/api/corrections/${id}/confirm`).set(bearer(m.token));
const score = async (id: number) =>
  (await db().query('SELECT home_goals, away_goals FROM fixtures WHERE id = $1', [id])).rows[0];

beforeAll(async () => {
  await resetChallenge(CHALLENGE);
  managers = await Promise.all(Array.from({ length: 4 }, () => registerManager(app)));
});
afterAll(async () => {
  await deleteTestFixtures();
  await resetChallenge(CHALLENGE);
});

describe('/api/corrections', () => {
  it('needs a login', async () => {
    expect((await request(app).get('/api/corrections')).status).toBe(401);
    expect((await request(app).post('/api/corrections').send({})).status).toBe(401);
    expect((await request(app).post('/api/corrections/1/confirm')).status).toBe(401);
    expect((await request(app).delete('/api/corrections/1')).status).toBe(401);
  });

  it('validates proposals', async () => {
    const fixture_id = await finishedFixture();
    const scheduled = await insertFixture(Date.parse('2027-04-30T15:00:00Z'));
    const m = managers[0]!;
    for (const home_goals of [-1, 21, 1.5, '2', null, undefined]) {
      const res = await propose(m, { fixture_id, home_goals, away_goals: 0 });
      expect(res.status, String(home_goals)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const expectCode = async (payload: unknown, status: number, code: string) => {
      const res = await propose(m, payload);
      expect(res.status).toBe(status);
      expect(res.body.error.code).toBe(code);
    };
    await expectCode({ home_goals: 1, away_goals: 1 }, 400, 'VALIDATION_ERROR');
    await expectCode({ fixture_id: 2_000_000_000, home_goals: 1, away_goals: 1 }, 404, 'NOT_FOUND');
    await expectCode({ fixture_id: scheduled, home_goals: 1, away_goals: 1 }, 409, 'FIXTURE_NOT_FINISHED');
    await expectCode({ fixture_id, home_goals: 1, away_goals: 0 }, 400, 'SCORE_UNCHANGED');
  });

  it('allows one open correction per fixture, also under concurrency; withdrawing frees it', async () => {
    const fixture_id = await finishedFixture();
    const results = await Promise.all(managers.map((m) => propose(m, { fixture_id, home_goals: 2, away_goals: 2 })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    const owner = results.findIndex((r) => r.status === 201);
    const id = results[owner]!.body.id as number;

    const list = await request(app).get('/api/corrections').query({ fixture_id }).set(bearer(managers[0]!.token));
    expect(list.body).toMatchObject({ total: 1, items: [{ id, confirmations: 0, confirmed_by_me: false }] });

    const del = (m: Session) => request(app).delete(`/api/corrections/${id}`).set(bearer(m.token));
    expect((await del(managers[(owner + 1) % 4]!)).status).toBe(403);
    expect((await del(managers[owner]!)).status).toBe(204);
    expect((await del(managers[owner]!)).status).toBe(409);
    expect((await confirm(managers[0]!, id)).body.error.code).toBe('CORRECTION_NOT_OPEN');
    expect((await confirm(managers[0]!, 2_000_000_000)).status).toBe(404);
    expect((await propose(managers[0]!, { fixture_id, home_goals: 2, away_goals: 2 })).status).toBe(201);
  });

  it('three managers: applied on the third confirmation, predictions rescored, not a solve', async () => {
    const fixture_id = await finishedFixture();
    await insertPrediction(managers[0]!.manager.id, fixture_id, 1, 0);
    await insertPrediction(managers[1]!.manager.id, fixture_id, 0, 2);
    const { id } = (await propose(managers[0]!, { fixture_id, home_goals: 0, away_goals: 2 })).body;

    const first = await confirm(managers[0]!, id);
    expect(first.body).toMatchObject({ applied: false, correction: { confirmations: 1, confirmed_by_me: true } });
    expect((await confirm(managers[1]!, id)).body.applied).toBe(false);
    expect(await score(fixture_id)).toEqual({ home_goals: 1, away_goals: 0 });
    const last = await confirm(managers[2]!, id);
    expect(last.body).toMatchObject({ applied: true, correction: { status: 'applied', confirmations: 3 } });

    expect(await score(fixture_id)).toEqual({ home_goals: 0, away_goals: 2 });
    const { rows } = await db().query('SELECT points FROM predictions WHERE fixture_id = $1 ORDER BY manager_id', [
      fixture_id,
    ]);
    expect(rows.map((r) => r.points)).toEqual([0, 3]);
    expect((await confirm(managers[3]!, id)).status).toBe(409);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
  });

  it('simultaneous confirmations by different managers apply it once', async () => {
    const fixture_id = await finishedFixture();
    const { id } = (await propose(managers[0]!, { fixture_id, home_goals: 3, away_goals: 3 })).body;
    const results = await Promise.all(managers.map((m) => confirm(m, id)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 409]);
    expect(results.filter((r) => r.body.applied === true)).toHaveLength(1);
    expect(await score(fixture_id)).toEqual({ home_goals: 3, away_goals: 3 });
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
  });
});
