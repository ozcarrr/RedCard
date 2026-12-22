import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { normalizeSharePath, SHARE_PATH_MAX } from '../src/lib/share-path.ts';
import { generateShareCode, SHARE_LINKS_PER_DAY } from '../src/routes/share.ts';
import { bearer, db, login, makeApp, registerManager, seedManager } from './helpers.ts';

const app = makeApp();
const PAULA = seedManager('paula_cabrera22');

/** A redirect target that can only stay on this origin: one `/`, never followed by `/` or `\`. */
function expectSafeLocation(location: string | undefined): void {
  expect(location).toBeTypeOf('string');
  expect(location).toMatch(/^\/(?![/\\])/);
  expect(location).not.toMatch(/[\s\\]/);
}

async function share(token: string, path: unknown) {
  return request(app).post('/api/share').set(bearer(token)).send({ path });
}

async function hitsOf(code: string): Promise<number> {
  const { rows } = await db().query<{ hits: number }>('SELECT hits FROM share_links WHERE code = $1', [code]);
  return rows[0]!.hits;
}

describe('share codes', () => {
  it('are 8 base62 characters and random', () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateShareCode()));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[A-Za-z0-9]{8}$/);
  });
});

describe('POST /api/share — allowed paths', () => {
  const ALLOWED: Array<[string, string]> = [
    ['/players/1', '/players/1'],
    ['/players/716', '/players/716'],
    ['/players/716/', '/players/716'],
    ['/players/2147483647', '/players/2147483647'],
    ['/clubs/3', '/clubs/3'],
    ['/squads', '/squads'],
    ['/fixtures', '/fixtures'],
    ['/fixtures?league=premier-league', '/fixtures?league=premier-league'],
    ['/fixtures?matchday=12', '/fixtures?matchday=12'],
    ['/fixtures?league=primera-division&matchday=3', '/fixtures?league=primera-division&matchday=3'],
    ['/fixtures?matchday=3&league=primera-division', '/fixtures?league=primera-division&matchday=3'],
    ['/leaderboard', '/leaderboard'],
    ['/predictions', '/predictions'],
    // Other pages of the app are kept as they are (existing or not).
    ['/transfers', '/transfers'],
    ['/players/', '/players'],
    ['/players?position=GK&page=2', '/players?position=GK&page=2'],
    ['/score-board', '/score-board'],
    ['/players/1/edit', '/players/1/edit'],
    ['/no-such-page', '/no-such-page'],
  ];

  it.each(ALLOWED)('accepts %s', async (input, canonical) => {
    expect(normalizeSharePath(input)).toBe(canonical);
    const s = await login(app, PAULA.username);
    const res = await share(s.token, input);
    expect([200, 201]).toContain(res.status);
    expect(res.body).toMatchObject({ code: expect.stringMatching(/^[A-Za-z0-9]{8}$/), path: canonical });
  });

  it('creates a new link (201) and reuses it for the same creator and path (200)', async () => {
    const s = await registerManager(app, { prefix: 'share' });
    const first = await share(s.token, '/clubs/5');
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ path: '/clubs/5', hits: 0, reused: false });
    const again = await share(s.token, '/clubs/5/');
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ code: first.body.code, reused: true });

    // Another manager sharing the same page gets their own link.
    const other = await registerManager(app, { prefix: 'share' });
    const theirs = await share(other.token, '/clubs/5');
    expect(theirs.status).toBe(201);
    expect(theirs.body.code).not.toBe(first.body.code);
  });

  it('reuses one link when the same page is shared concurrently', async () => {
    const s = await registerManager(app, { prefix: 'share' });
    const results = await Promise.all(Array.from({ length: 5 }, () => share(s.token, '/players/42')));
    for (const r of results) expect([200, 201]).toContain(r.status);
    expect(new Set(results.map((r) => r.body.code)).size).toBe(1);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it('requires login', async () => {
    const res = await request(app).post('/api/share').send({ path: '/players/1' });
    expect(res.status).toBe(401);
  });
});

describe('POST /api/share — rejected paths', () => {
  const REJECTED: unknown[] = [
    // Absolute and scheme-relative URLs
    'https://evil.test',
    'http://evil.test/players/1',
    'HTTPS://evil.test',
    '//evil.test',
    '///evil.test',
    '//evil.test/players/1',
    '\\\\evil.test',
    '\\/evil.test',
    '/players/1\\..\\..\\x',
    // Encoded slashes, dots and friends
    '/%2F%2Fevil.test',
    '/%2f%2fevil.test',
    '%2F%2Fevil.test',
    '/players/1%2F..%2F..%2Fx',
    '/%5Cevil.test',
    '/players/%31',
    // Traversal
    '/players/1/../../x',
    '/players/../admin',
    '/./players/1',
    '/players/1/.',
    '..',
    // Other schemes
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'mailto:someone@example.test',
    // Not an absolute in-app path
    '',
    'players/1',
    '?league=x',
    '/',
    '#/players/1',
    // Server endpoints, not pages
    '/api',
    '/api/players/1',
    '/API/players/1',
    '/api\\players\\1',
    '/s/Ab3dE9xQ',
    // Empty segments
    '/players//1',
    '/leaderboard//',
    // Bad ids
    '/players/abc',
    '/players/-1',
    '/players/+1',
    '/players/0',
    '/players/007',
    '/players/1.5',
    '/players/1e3',
    '/players/0x10',
    '/players/2147483648',
    '/players/99999999999999999999',
    '/clubs/x',
    '/clubs/1;drop',
    '/players/１',
    // Query strings where none belongs, or bad fixtures filters
    '/players/1?x=1',
    '/leaderboard?next=//evil.test',
    '/squads?x',
    '/fixtures?',
    '/fixtures?league=',
    '/fixtures?league',
    '/fixtures?=x',
    '/fixtures?league=premier-league&evil=1',
    '/fixtures?league=Premier-League',
    '/fixtures?league=premier league',
    '/fixtures?league=-premier',
    '/fixtures?league=premier--league',
    '/fixtures?league=<script>',
    '/fixtures?league=a&league=b',
    '/fixtures?matchday=abc',
    '/fixtures?matchday=0',
    '/fixtures?matchday=101',
    '/fixtures?matchday=1&matchday=2',
    '/fixtures?league=x?y',
    '/fixtures?league=premier-league&',
    '/fixtures?league=premier-league&&matchday=1',
    '/fixtures?next=https://evil.test',
    '/fixtures#top',
    // Whitespace, control characters, header injection, non-ASCII
    '/players/1\n',
    '/players/1\r\nLocation: //evil.test',
    '/players/1%0d%0aSet-Cookie:x=1',
    '/players/1\t',
    ' /players/1',
    '/players/1 ',
    '/players/ 1',
    '/players/1\u0000',
    '/players/1\u2028',
    '/plаyers/1', // Cyrillic "а"
    // Over-long
    `/${'a'.repeat(SHARE_PATH_MAX)}`,
    `/fixtures?league=${'a'.repeat(SHARE_PATH_MAX)}`,
    `/players/1${'/'.repeat(SHARE_PATH_MAX)}`,
    // Not a string
    123,
    null,
    true,
    ['/players/1'],
    { path: '/players/1' },
  ];

  it.each(REJECTED.map((p) => [JSON.stringify(p), p]))('rejects %s', async (_label, input) => {
    expect(normalizeSharePath(input)).toBeNull();
    const s = await login(app, PAULA.username);
    const res = await share(s.token, input);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SHARE_PATH');
  });

  it('rejects a missing path', async () => {
    const s = await login(app, PAULA.username);
    const res = await request(app).post('/api/share').set(bearer(s.token)).send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_SHARE_PATH');
  });
});

describe('GET /s/:code', () => {
  it('302s to the stored path, increments hits, and sets no-referrer / no-store', async () => {
    const s = await registerManager(app, { prefix: 'share' });
    const created = await share(s.token, '/fixtures?matchday=2&league=premier-league');
    expect(created.status).toBe(201);
    const { code } = created.body as { code: string };

    for (let i = 1; i <= 3; i += 1) {
      const res = await request(app).get(`/s/${code}`).redirects(0);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/fixtures?league=premier-league&matchday=2');
      expectSafeLocation(res.headers.location);
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(await hitsOf(code)).toBe(i);
    }
  });

  it('redirects every allowed kind of page to a safe relative location', async () => {
    const s = await registerManager(app, { prefix: 'share' });
    for (const path of ['/players/9', '/clubs/2', '/squads', '/fixtures', '/leaderboard', '/predictions']) {
      const created = await share(s.token, path);
      const res = await request(app).get(`/s/${created.body.code}`).redirects(0);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe(path);
      expectSafeLocation(res.headers.location);
    }
  });

  it.each(['ZZZZZZZZ', 'abc', 'Ab3dE9xQ1', '%2F%2Fevil.test', '..%2F..%2F', 'Ab3dE9x%0A'])(
    'unknown or malformed code %s → /?share=missing',
    async (code) => {
      const res = await request(app).get(`/s/${code}`).redirects(0);
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/?share=missing');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['cache-control']).toBe('no-store');
    },
  );

  const TAMPERED = [
    'https://evil.test',
    '//evil.test',
    '/%2F%2Fevil.test',
    '/players/1/../../x',
    'javascript:alert(1)',
    '/players/1\r\nSet-Cookie: x=1',
    '/api/me',
    '/players/abc',
  ];

  it.each(TAMPERED)('does not follow a tampered row pointing at %j', async (evil) => {
    const s = await registerManager(app, { prefix: 'share' });
    const code = generateShareCode();
    await db().query('INSERT INTO share_links (code, target_path, created_by) VALUES ($1, $2, $3)', [
      code,
      evil,
      s.manager.id,
    ]);
    const res = await request(app).get(`/s/${code}`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/?share=missing');
    expectSafeLocation(res.headers.location);
    expect(await hitsOf(code)).toBe(0);
  });

  it('is subject to the Host allow-list', async () => {
    const res = await request(app).get('/s/ZZZZZZZZ').set('Host', 'evil.test').redirects(0);
    expect(res.status).toBe(421);
  });
});

describe('share link quota', () => {
  it(`allows ${SHARE_LINKS_PER_DAY} new links per manager per day, then 429; reuse still works`, async () => {
    const s = await registerManager(app, { prefix: 'share' });
    // Pre-fill all but one of today's links straight into the table.
    for (let i = 1; i < SHARE_LINKS_PER_DAY; i += 1) {
      await db().query('INSERT INTO share_links (code, target_path, created_by) VALUES ($1, $2, $3)', [
        generateShareCode(),
        `/players/${i}`,
        s.manager.id,
      ]);
    }
    const last = await share(s.token, `/players/${SHARE_LINKS_PER_DAY}`);
    expect(last.status).toBe(201);

    const over = await share(s.token, '/clubs/1');
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('SHARE_RATE_LIMITED');

    // Sharing a page you already have a link for is not a new link.
    const reused = await share(s.token, '/players/1');
    expect(reused.status).toBe(200);
    expect(reused.body.reused).toBe(true);

    // Other managers are unaffected.
    const other = await registerManager(app, { prefix: 'share' });
    expect((await share(other.token, '/clubs/1')).status).toBe(201);

    // Links older than a day no longer count.
    await db().query(`UPDATE share_links SET created_at = now() - interval '25 hours' WHERE created_by = $1`, [
      s.manager.id,
    ]);
    expect((await share(s.token, '/clubs/1')).status).toBe(201);
  });
});

describe('GET /api/share/mine', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/share/mine')).status).toBe(401);
  });

  it('lists only your own links, with hit counts', async () => {
    const a = await registerManager(app, { prefix: 'share' });
    const b = await registerManager(app, { prefix: 'share' });
    const a1 = (await share(a.token, '/players/3')).body.code as string;
    const a2 = (await share(a.token, '/leaderboard')).body.code as string;
    const b1 = (await share(b.token, '/players/3')).body.code as string;
    await request(app).get(`/s/${a1}`).redirects(0);
    await request(app).get(`/s/${a1}`).redirects(0);
    await request(app).get(`/s/${b1}`).redirects(0);

    const res = await request(app).get('/api/share/mine').set(bearer(a.token));
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    const codes = res.body.items.map((l: { code: string }) => l.code);
    expect(codes.sort()).toEqual([a1, a2].sort());
    expect(codes).not.toContain(b1);
    const byCode = new Map(res.body.items.map((l: { code: string }) => [l.code, l]));
    expect(byCode.get(a1)).toMatchObject({ path: '/players/3', hits: 2 });
    expect(byCode.get(a2)).toMatchObject({ path: '/leaderboard', hits: 0 });

    const mineB = await request(app).get('/api/share/mine').set(bearer(b.token));
    expect(mineB.body.items).toEqual([expect.objectContaining({ code: b1, hits: 1 })]);
  });

  it('keeps links when their creator is deleted (created_by becomes NULL)', async () => {
    const s = await registerManager(app, { prefix: 'share' });
    const code = (await share(s.token, '/players/8')).body.code as string;
    // Delete the manager inside a transaction we roll back, so the shared test data is untouched.
    const client = await db().connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM managers WHERE id = $1', [s.manager.id]);
      const { rows } = await client.query('SELECT created_by FROM share_links WHERE code = $1', [code]);
      expect(rows[0]).toEqual({ created_by: null });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
