import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MAX_INT4, toPositiveInt } from '../src/http/params.ts';
import { bearer, db, login, makeApp } from './helpers.ts';

const app = makeApp();

describe('seed load', () => {
  it('loaded every table and hashed passwords', async () => {
    const counts = await db().query(`SELECT
      (SELECT count(*) FROM leagues) AS leagues, (SELECT count(*) FROM clubs) AS clubs,
      (SELECT count(*) FROM players) AS players, (SELECT count(*) FROM managers) AS managers,
      (SELECT count(*) FROM squads) AS squads, (SELECT count(*) FROM fixtures) AS fixtures`);
    expect(counts.rows[0]).toMatchObject({ leagues: 2, clubs: 40, fixtures: 760 });
    expect(counts.rows[0].players).toBeGreaterThanOrEqual(960);
    const { rows } = await db().query("SELECT password_hash FROM managers WHERE username = 'admin'");
    expect(rows[0].password_hash).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('leagues, clubs, fixtures', () => {
  it('GET /api/leagues', async () => {
    const res = await request(app).get('/api/leagues');
    expect(res.status).toBe(200);
    expect(res.body.items.map((l: { slug: string }) => l.slug)).toEqual(['premier-league', 'primera-division']);
  });

  it('GET /api/clubs filters by league slug', async () => {
    const all = await request(app).get('/api/clubs');
    expect(all.body.total).toBe(40);
    const pl = await request(app).get('/api/clubs?league=premier-league');
    expect(pl.body.total).toBe(20);
    for (const c of pl.body.items) {
      expect(c.league.slug).toBe('premier-league');
      expect(c.badge).toBe(`/api/clubs/${c.id}/badge`);
      expect(c.colors.primary).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it('GET /api/clubs/:id includes the players', async () => {
    const res = await request(app).get('/api/clubs/2');
    expect(res.status).toBe(200);
    expect(res.body.players).toHaveLength(24);
    expect((await request(app).get('/api/clubs/999')).status).toBe(404);
  });

  it('GET /api/clubs/:id/badge serves the seed SVG', async () => {
    const res = await request(app).get('/api/clubs/2/badge');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/svg\+xml/);
    expect(res.body.toString()).toContain('<svg');
    expect((await request(app).get('/api/clubs/999/badge')).status).toBe(404);
    expect((await request(app).get('/api/clubs/..%2f..%2fpackage.json/badge')).status).toBe(404);
  });

  it('GET /api/fixtures filters and paginates', async () => {
    const res = await request(app).get('/api/fixtures?league=premier-league&matchday=1');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 10, page: 1, page_size: 20 });
    for (const f of res.body.items) {
      expect(f.matchday).toBe(1);
      expect(f.status).toBe('finished');
      expect(f.home_club).toMatchObject({ id: expect.any(Number), short_name: expect.any(String) });
    }
    const all = await request(app).get('/api/fixtures');
    expect(all.body.total).toBe(760);
    expect((await request(app).get('/api/fixtures?matchday=x')).status).toBe(400);
  });

  it('GET /api/fixtures filters by an inclusive date range', async () => {
    const res = await request(app).get('/api/fixtures?from=2026-08-14&to=2026-08-16&page_size=100');
    expect(res.status).toBe(200);
    expect(res.body.total).toBeGreaterThan(0);
    expect(res.body.items).toHaveLength(res.body.total);
    for (const f of res.body.items) {
      expect(f.kickoff >= '2026-08-14T00:00:00' && f.kickoff < '2026-08-17T00:00:00', f.kickoff).toBe(true);
    }
    // `to` includes the whole day: the fixtures on 2026-08-14 are found with from = to.
    const oneDay = await request(app).get('/api/fixtures?from=2026-08-14&to=2026-08-14');
    expect(oneDay.body.total).toBeGreaterThan(0);
    expect(oneDay.body.total).toBeLessThanOrEqual(res.body.total);
    // Combines with the other filters; an empty range is just empty.
    const pl = await request(app).get('/api/fixtures?league=premier-league&from=2026-08-14&to=2026-08-16');
    for (const f of pl.body.items) expect(f.league.slug).toBe('premier-league');
    const none = await request(app).get('/api/fixtures?from=2030-01-01');
    expect(none.status).toBe(200);
    expect(none.body).toMatchObject({ items: [], total: 0 });
  });
});

describe('LLM stubs (phase 3 placeholders)', () => {
  it('require login', async () => {
    expect((await request(app).post('/api/scout/chat').send({ message: 'hi' })).status).toBe(401);
    expect((await request(app).post('/api/director/review').send({ player_id: 1 })).status).toBe(401);
  });

  it('return 503 LLM_DISABLED when no LLM is configured', async () => {
    const s = await login(app, 'jordand75');
    for (const [path, body] of [
      ['/api/scout/chat', { message: 'hi' }],
      ['/api/director/review', { player_id: 1 }],
    ] as const) {
      const res = await request(app).post(path).set(bearer(s.token)).send(body);
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ error: { code: 'LLM_DISABLED', message: expect.any(String) } });
    }
  });

  it('director review runs when an LLM is configured (the mock publishes nothing; see director.test.ts)', async () => {
    const mockApp = makeApp({ LLM_PROVIDER: 'mock' });
    const s = await login(mockApp, 'jordand75');
    const res = await request(mockApp).post('/api/director/review').set(bearer(s.token)).send({ player_id: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ report: null, tool_calls: [] });
  });
});

describe('toPositiveInt', () => {
  it('accepts 1 … int4 max and rejects everything else', () => {
    expect(MAX_INT4).toBe(2147483647);
    expect(toPositiveInt('1')).toBe(1);
    expect(toPositiveInt('2147483647')).toBe(2147483647);
    expect(toPositiveInt(2147483647)).toBe(2147483647);
    for (const bad of ['2147483648', '999999999999999', '0', '-1', '1.5', 'abc', '', 2147483648, 0, -3, 1.5, null]) {
      expect(toPositiveInt(bad), String(bad)).toBeUndefined();
    }
  });

  it('turns oversized ids into 400/404 instead of a 500', async () => {
    expect((await request(app).get('/api/fixtures?club_id=2147483648')).status).toBe(400);
    expect((await request(app).get('/api/clubs/2147483648')).status).toBe(404);
    const s = await login(app, 'jordand75');
    expect((await request(app).get('/api/scouting-notes/2147483648').set(bearer(s.token))).status).toBe(404);
    expect((await request(app).get('/api/scouting-notes?player_id=2147483648').set(bearer(s.token))).status).toBe(400);
  });
});

describe('errors', () => {
  it('uses the { error: { code, message } } format and never leaks internals', async () => {
    const res = await request(app).post('/api/auth/login').set('content-type', 'application/json').send('{oops');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { code: 'INVALID_JSON', message: expect.any(String) } });
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.ts|stack/i);
  });
});
