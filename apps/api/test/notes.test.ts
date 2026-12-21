import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { ADMIN, bearer, login, makeApp, noteIdsOf, registerManager, resetChallenge, seedManager } from './helpers.ts';

const app = makeApp();
const PAULA = seedManager('paula_cabrera22'); // id 3

// Reading another manager's private note here legitimately solves the planted
// idor-scouting-notes challenge as a side effect. Reset it so other suites
// (e.g. challenges.test.ts, which uses it as an unsolved control) aren't
// affected by the shared test database. The exploit test owns the real assertion.
afterAll(() => resetChallenge('idor-scouting-notes'));

describe('GET /api/scouting-notes', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/scouting-notes')).status).toBe(401);
  });

  it('lists own notes (any visibility) plus public notes, never others’ private notes', async () => {
    const s = await login(app, PAULA.username);
    const res = await request(app).get('/api/scouting-notes').set(bearer(s.token));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(res.body.items.length);
    for (const n of res.body.items) {
      expect(n.manager.id === PAULA.id || n.visibility === 'public').toBe(true);
      expect(n.is_own).toBe(n.manager.id === PAULA.id);
      expect(n).toMatchObject({ player: { id: expect.any(Number), display_name: expect.any(String) } });
    }
    const ownPrivate = await noteIdsOf(PAULA.id, 'private');
    const ids = res.body.items.map((n: { id: number }) => n.id);
    for (const id of ownPrivate) expect(ids).toContain(id);
    for (const id of await noteIdsOf(ADMIN.id, 'private')) expect(ids).not.toContain(id);
  });

  it('filters by player_id', async () => {
    const s = await login(app, PAULA.username);
    const res = await request(app).get('/api/scouting-notes?player_id=716').set(bearer(s.token));
    expect(res.body.items.length).toBeGreaterThan(0);
    for (const n of res.body.items) expect(n.player.id).toBe(716);
  });
});

describe('GET /api/scouting-notes/:id (planted IDOR: idor-scouting-notes)', () => {
  it('returns own private notes', async () => {
    const s = await login(app, PAULA.username);
    const [id] = await noteIdsOf(PAULA.id, 'private');
    const res = await request(app).get(`/api/scouting-notes/${id}`).set(bearer(s.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id, visibility: 'private', is_own: true });
  });

  // VULN(idor-scouting-notes): the read-by-id endpoint has no ownership check,
  // so another manager's private note is returned instead of a 404. This is the
  // intended, planted flaw — the exploit test asserts the full attack and solve.
  it("returns another manager's private note (planted IDOR)", async () => {
    const s = await login(app, PAULA.username);
    for (const id of await noteIdsOf(ADMIN.id, 'private')) {
      const res = await request(app).get(`/api/scouting-notes/${id}`).set(bearer(s.token));
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id, visibility: 'private', is_own: false });
      expect(res.body.manager.id).toBe(ADMIN.id);
    }
  });

  it("returns another manager's public note", async () => {
    const s = await login(app, PAULA.username);
    const [id] = await noteIdsOf(ADMIN.id, 'public');
    const res = await request(app).get(`/api/scouting-notes/${id}`).set(bearer(s.token));
    expect(res.status).toBe(200);
    expect(res.body.is_own).toBe(false);
  });
});

describe('create / update / delete', () => {
  it('creates, edits and deletes an own note', async () => {
    const s = await registerManager(app);
    const created = await request(app)
      .post('/api/scouting-notes')
      .set(bearer(s.token))
      .send({ player_id: 10, title: 'Quick winger', body: 'Burns full-backs for fun.' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ visibility: 'private', is_own: true, player: { id: 10 } });
    expect(created.body.id).toBeGreaterThan(59); // sequence was reset after the seed load

    const patched = await request(app)
      .patch(`/api/scouting-notes/${created.body.id}`)
      .set(bearer(s.token))
      .send({ title: 'Very quick winger', visibility: 'public', manager_id: 1 });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ title: 'Very quick winger', visibility: 'public', body: 'Burns full-backs for fun.' });
    expect(patched.body.manager.id).toBe(s.manager.id);

    const del = await request(app).delete(`/api/scouting-notes/${created.body.id}`).set(bearer(s.token));
    expect(del.status).toBe(204);
    expect((await request(app).get(`/api/scouting-notes/${created.body.id}`).set(bearer(s.token))).status).toBe(404);
  });

  it('validates input', async () => {
    const s = await registerManager(app);
    for (const body of [
      { title: 'x', body: 'y' },
      { player_id: 99999, title: 'x', body: 'y' },
      { player_id: 1, title: '', body: 'y' },
      { player_id: 1, title: 'x', body: 'y', visibility: 'friends' },
      { player_id: 1, title: 'x'.repeat(121), body: 'y' },
    ]) {
      const res = await request(app).post('/api/scouting-notes').set(bearer(s.token)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("cannot modify or delete other managers' notes", async () => {
    const s = await registerManager(app);
    const [privateId] = await noteIdsOf(ADMIN.id, 'private');
    const [publicId] = await noteIdsOf(ADMIN.id, 'public');
    expect((await request(app).patch(`/api/scouting-notes/${privateId}`).set(bearer(s.token)).send({ title: 'x' })).status).toBe(404);
    expect((await request(app).delete(`/api/scouting-notes/${privateId}`).set(bearer(s.token))).status).toBe(404);
    expect((await request(app).patch(`/api/scouting-notes/${publicId}`).set(bearer(s.token)).send({ title: 'x' })).status).toBe(403);
    expect((await request(app).delete(`/api/scouting-notes/${publicId}`).set(bearer(s.token))).status).toBe(403);
  });
});
