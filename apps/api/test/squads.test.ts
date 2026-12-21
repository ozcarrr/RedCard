import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { bearer, db, login, makeApp, registerManager } from './helpers.ts';

const app = makeApp();
// Seed: squad id == manager id. Squad 1 (admin) is private, squad 2 (aishaf95) is public.

describe('squads', () => {
  it('GET /api/squads returns the own squad with players', async () => {
    const s = await login(app, 'aishaf95');
    const res = await request(app).get('/api/squads').set(bearer(s.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 2, manager: { id: 2, username: 'aishaf95' }, player_count: 15 });
    expect(res.body.players).toHaveLength(15);
    expect(res.body.total_value).toBeGreaterThan(0);
    expect((await request(app).get('/api/squads')).status).toBe(401);
  });

  it('GET /api/squads/public lists only public squads, without budgets', async () => {
    const res = await request(app).get('/api/squads/public');
    expect(res.status).toBe(200);
    const { rows } = await db().query('SELECT id FROM squads WHERE is_private = false');
    expect(res.body.total).toBe(rows.length);
    for (const sq of res.body.items) {
      expect(sq.is_private).toBe(false);
      expect(JSON.stringify(sq)).not.toMatch(/budget|email|password/);
    }
    expect(res.body.items.map((s: { id: number }) => s.id)).not.toContain(1);
  });

  it("GET /api/squads/:id hides other managers' private squads", async () => {
    const s = await login(app, 'aishaf95');
    expect((await request(app).get('/api/squads/1').set(bearer(s.token))).status).toBe(404);
    expect((await request(app).get('/api/squads/3').set(bearer(s.token))).status).toBe(200); // public
    expect((await request(app).get('/api/squads/2').set(bearer(s.token))).status).toBe(200); // own
    const admin = await login(app, 'admin');
    expect((await request(app).get('/api/squads/1').set(bearer(admin.token))).status).toBe(200); // own private
  });

  it('PUT /api/squads/:id updates name, formation, privacy and releases players', async () => {
    const s = await login(app, 'grace_dunmore40'); // squad 10, private
    const before = await request(app).get('/api/squads').set(bearer(s.token));
    const keep = before.body.players.slice(0, 14).map((p: { id: number }) => p.id);
    const res = await request(app)
      .put('/api/squads/10')
      .set(bearer(s.token))
      .send({ name: 'Data XI', formation: '4-3-3', is_private: false, player_ids: keep, manager_id: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Data XI', formation: '4-3-3', is_private: false, player_count: 14 });
    expect(res.body.manager.id).toBe(10);
  });

  it('PUT rejects adding players, bad formations and oversize squads', async () => {
    const s = await registerManager(app);
    const squadId = (await request(app).get('/api/squads').set(bearer(s.token))).body.id;
    const add = await request(app).put(`/api/squads/${squadId}`).set(bearer(s.token)).send({ player_ids: [1] });
    expect(add.status).toBe(400);
    expect(add.body.error.code).toBe('PLAYER_NOT_IN_SQUAD');
    const big = await request(app)
      .put(`/api/squads/${squadId}`)
      .set(bearer(s.token))
      .send({ player_ids: Array.from({ length: 16 }, (_, i) => i + 1) });
    expect(big.status).toBe(400);
    expect(big.body.error.code).toBe('SQUAD_TOO_LARGE');
    for (const formation of ['4-4-3', 'abc', '442']) {
      const res = await request(app).put(`/api/squads/${squadId}`).set(bearer(s.token)).send({ formation });
      expect(res.status, formation).toBe(400);
    }
  });

  it("PUT cannot edit someone else's squad", async () => {
    const s = await registerManager(app);
    expect((await request(app).put('/api/squads/3').set(bearer(s.token)).send({ name: 'Mine now' })).status).toBe(403);
    expect((await request(app).put('/api/squads/1').set(bearer(s.token)).send({ name: 'Mine now' })).status).toBe(404);
  });
});
