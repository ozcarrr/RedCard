import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { bearer, db, login, makeApp } from './helpers.ts';

const app = makeApp();

describe('GET /api/players', () => {
  it('paginates with page_size 20 by default', async () => {
    const res = await request(app).get('/api/players');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 960, page: 1, page_size: 20 });
    expect(res.body.items).toHaveLength(20);
    const first = res.body.items[0];
    expect(first).toMatchObject({
      id: expect.any(Number),
      display_name: expect.any(String),
      position: expect.stringMatching(/^(GK|DF|MF|FW)$/),
      overall: expect.any(Number),
      market_value: expect.any(Number),
      club: { id: expect.any(Number), name: expect.any(String), short_name: expect.any(String) },
    });
    expect(first.date_of_birth).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Default sort: overall desc
    const overalls = res.body.items.map((p: { overall: number }) => p.overall);
    expect(overalls).toEqual([...overalls].sort((a, b) => b - a));

    const page2 = await request(app).get('/api/players?page=2');
    expect(page2.body.page).toBe(2);
    const ids1 = new Set(res.body.items.map((p: { id: number }) => p.id));
    expect(page2.body.items.some((p: { id: number }) => ids1.has(p.id))).toBe(false);
  });

  it('caps page_size at 100', async () => {
    const res = await request(app).get('/api/players?page_size=500');
    expect(res.body.page_size).toBe(100);
    expect(res.body.items).toHaveLength(100);
  });

  it('filters by position, club and text, and sorts', async () => {
    const gk = await request(app).get('/api/players?position=gk&club_id=2&page_size=100');
    expect(gk.status).toBe(200);
    expect(gk.body.total).toBeGreaterThan(0);
    for (const p of gk.body.items) {
      expect(p.position).toBe('GK');
      expect(p.club.id).toBe(2);
    }

    const { rows } = await db().query('SELECT last_name FROM players WHERE id = 1');
    const q = rows[0].last_name.slice(0, 4).toLowerCase();
    const text = await request(app).get(`/api/players?q=${encodeURIComponent(q)}`);
    expect(text.body.total).toBeGreaterThan(0);
    for (const p of text.body.items) {
      expect(`${p.display_name} ${p.first_name} ${p.last_name}`.toLowerCase()).toContain(q);
    }

    const byName = await request(app).get('/api/players?sort=name&order=asc&page_size=10');
    const names = byName.body.items.map((p: { display_name: string }) => p.display_name);
    const expected = await db().query('SELECT display_name FROM players ORDER BY display_name ASC, id LIMIT 10');
    expect(names).toEqual(expected.rows.map((r) => r.display_name));

    const byValue = await request(app).get('/api/players?sort=market_value&order=asc&page_size=10');
    const values = byValue.body.items.map((p: { market_value: number }) => p.market_value);
    expect(values).toEqual([...values].sort((a, b) => a - b));
  });

  it('rejects invalid parameters with 400', async () => {
    for (const qs of [
      'position=XX',
      'sort=password_hash',
      'order=sideways',
      'club_id=abc',
      'page=0',
      'club_id=2147483648', // > int4 max: must be a 400, not a PostgreSQL overflow 500
      'page=99999999999999',
      'page_size=2147483648',
    ]) {
      const res = await request(app).get(`/api/players?${qs}`);
      expect(res.status, qs).toBe(400);
      expect(res.body.error.code).toBe('INVALID_PARAM');
    }
  });

  it('returns an empty page for no matches', async () => {
    const res = await request(app).get('/api/players?q=zzzzzzzzz');
    expect(res.body).toMatchObject({ items: [], total: 0 });
  });
});

describe('GET /api/players/:id', () => {
  it('returns the detail with ratings and both bios', async () => {
    const res = await request(app).get('/api/players/1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: 1,
      club: { id: 1, badge: '/api/clubs/1/badge' },
      ratings: { overall: expect.any(Number), pace: expect.any(Number) },
      bio: { en: expect.any(String), es: expect.any(String) },
      bio_updated_by: null,
    });
  });

  it('404s for unknown ids', async () => {
    expect((await request(app).get('/api/players/99999')).status).toBe(404);
    expect((await request(app).get('/api/players/abc')).status).toBe(404);
    // int4 boundary: the largest int is a normal miss, anything above is a 404 too (never a 500).
    expect((await request(app).get('/api/players/2147483647')).status).toBe(404);
    expect((await request(app).get('/api/players/2147483648')).status).toBe(404);
    expect((await request(app).get('/api/players/999999999999999')).status).toBe(404);
  });
});

describe('PUT /api/players/:id/bio', () => {
  it('requires login', async () => {
    const res = await request(app).put('/api/players/5/bio').send({ bio: { en: 'hi' } });
    expect(res.status).toBe(401);
  });

  it('lets any manager edit a bio and records who did it', async () => {
    const s = await login(app, 'mariaf91');
    const res = await request(app)
      .put('/api/players/5/bio')
      .set(bearer(s.token))
      .send({ bio: { es: 'Un lateral incansable.' } });
    expect(res.status).toBe(200);
    expect(res.body.bio.es).toBe('Un lateral incansable.');
    expect(res.body.bio.en).not.toBe('');
    expect(res.body.bio_updated_by).toEqual({ id: 9, username: 'mariaf91', display_name: 'María Ferrer' });
    expect(res.body.bio_updated_at).toEqual(expect.any(String));
  });

  it('enforces the 2000 character limit and input shape', async () => {
    const s = await login(app, 'mariaf91');
    const ok = await request(app).put('/api/players/6/bio').set(bearer(s.token)).send({ bio: { en: 'a'.repeat(2000) } });
    expect(ok.status).toBe(200);
    const tooLong = await request(app)
      .put('/api/players/6/bio')
      .set(bearer(s.token))
      .send({ bio: { en: 'a'.repeat(2001) } });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.code).toBe('BIO_TOO_LONG');
    for (const body of [{}, { bio: 'plain' }, { bio: {} }, { bio: { en: 5 } }]) {
      const res = await request(app).put('/api/players/6/bio').set(bearer(s.token)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await request(app).put('/api/players/99999/bio').set(bearer(s.token)).send({ bio: { en: 'x' } })).status).toBe(
      404,
    );
  });
});
