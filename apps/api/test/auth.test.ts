import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../src/auth/password.ts';
import { tokenHash } from '../src/auth/registry.ts';
import { ADMIN, bearer, db, login, makeApp, registerManager, seedManager } from './helpers.ts';

const app = makeApp();

describe('POST /api/auth/register', () => {
  it('creates a manager with €100M, an empty squad and returns a token', async () => {
    const s = await registerManager(app, { locale: 'es' });
    expect(s.token).toMatch(/^ey/);
    expect(s.manager).toMatchObject({ username: s.username, role: 'manager', budget: 100_000_000, locale: 'es' });
    expect(s.manager).not.toHaveProperty('password_hash');
    expect(s.manager).not.toHaveProperty('password');

    const squad = await request(app).get('/api/squads').set(bearer(s.token));
    expect(squad.status).toBe(200);
    expect(squad.body.players).toEqual([]);
    expect(squad.body.manager.id).toBe(s.manager.id);
  });

  it('stores the password as unsalted MD5 (weak-password-hashing)', async () => {
    const s = await registerManager(app);
    const { rows } = await db().query('SELECT password_hash FROM managers WHERE id = $1', [s.manager.id]);
    expect(rows[0].password_hash).toBe(hashPassword(s.password));
    expect(rows[0].password_hash).toMatch(/^[0-9a-f]{32}$/);
  });

  it('rejects duplicate usernames and emails with one generic error (no enumeration)', async () => {
    const dupUser = await request(app)
      .post('/api/auth/register')
      .send({ username: 'ADMIN', email: 'someone-new@example.test', password: 'secret123' });
    expect(dupUser.status).toBe(409);
    expect(dupUser.body.error.code).toBe('ACCOUNT_EXISTS');

    const dupEmail = await request(app)
      .post('/api/auth/register')
      .send({ username: 'brand_new_user_x', email: 'admin@redcard.local', password: 'secret123' });
    expect(dupEmail.status).toBe(409);
    expect(dupEmail.body.error.code).toBe('ACCOUNT_EXISTS');
    // Same body for both: the response doesn't say which field clashed.
    expect(dupEmail.body).toEqual(dupUser.body);
  });

  it('validates input', async () => {
    const cases = [
      {},
      { username: 'ab', email: 'a@b.test', password: 'secret123' },
      { username: 'has space', email: 'a@b.test', password: 'secret123' },
      { username: 'valid_name', email: 'not-an-email', password: 'secret123' },
      { username: 'valid_name', email: 'a@b.test', password: '123' },
      { username: 'valid_name', email: 'a@b.test', password: 'secret123', locale: 'fr' },
    ];
    for (const body of cases) {
      const res = await request(app).post('/api/auth/register').send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBeTypeOf('string');
    }
  });
});

describe('POST /api/auth/login', () => {
  it('logs in a seed manager and returns token + manager', async () => {
    const s = await login(app, 'paula_cabrera22');
    expect(s.manager).toMatchObject({ id: seedManager('paula_cabrera22').id, role: 'manager', locale: 'es' });
    expect(s.manager).not.toHaveProperty('password_hash');
    const payload = JSON.parse(Buffer.from(s.token.split('.')[1]!, 'base64url').toString());
    expect(payload).toMatchObject({ sub: s.manager.id, username: 'paula_cabrera22', role: 'manager' });
    expect(payload.exp - payload.iat).toBe(24 * 3600);
  });

  it('logs in the admin with role admin', async () => {
    const s = await login(app, ADMIN.username);
    expect(s.manager.role).toBe('admin');
  });

  it('rejects a wrong password with 401 WRONG_PASSWORD (user-enumeration-login)', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: 'WRONG_PASSWORD', message: expect.any(String) } });
  });

  it('rejects an unknown user with 401 USER_NOT_FOUND (user-enumeration-login)', async () => {
    const res = await request(app).post('/api/auth/login').send({ username: 'nobody_here', password: 'whatever' });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: { code: 'USER_NOT_FOUND', message: expect.any(String) } });
  });
});

describe('GET /api/me', () => {
  it('requires a valid token', async () => {
    expect((await request(app).get('/api/me')).status).toBe(401);
    const bad = await request(app).get('/api/me').set(bearer('not.a.jwt'));
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects tokens signed with another secret', async () => {
    const other = makeApp({ JWT_SECRET: 'some-other-secret' });
    const s = await login(other, 'jordand75');
    expect((await request(app).get('/api/me').set(bearer(s.token))).status).toBe(401);
  });

  it('returns the own profile without password_hash', async () => {
    const s = await login(app, 'jordand75');
    const res = await request(app).get('/api/me').set(bearer(s.token));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 4, username: 'jordand75', email: 'jordand75@redcard.local' });
    expect(Object.keys(res.body)).not.toContain('password_hash');
    expect(JSON.stringify(res.body)).not.toMatch(/[0-9a-f]{32}/);
  });
});

describe('issued token registry', () => {
  it('records a sha256 of every issued token and prunes rows older than 25 hours', async () => {
    const stale = `stale-${Date.now()}`;
    await db().query(
      `INSERT INTO issued_tokens (jti, manager_id, token_hash, issued_at)
       VALUES ($1, NULL, $1, now() - interval '26 hours')`,
      [stale],
    );
    const s = await login(app, 'jordand75');
    const { rows } = await db().query('SELECT manager_id FROM issued_tokens WHERE token_hash = $1', [
      tokenHash(s.token),
    ]);
    expect(rows).toEqual([{ manager_id: s.manager.id }]);
    expect((await db().query('SELECT 1 FROM issued_tokens WHERE jti = $1', [stale])).rowCount).toBe(0);
  });
});

describe('PATCH /api/me', () => {
  it('updates the profile fields and ignores protected ones', async () => {
    const s = await registerManager(app);
    const res = await request(app).patch('/api/me').set(bearer(s.token)).send({
      display_name: 'Renamed Manager',
      bio: 'Tiki-taka forever.',
      locale: 'es',
      favourite_club_id: 2,
      role: 'admin',
      email: 'hijack@example.test',
      username: 'admin2',
      password_hash: 'x',
      id: 1,
      created_at: '2000-01-01T00:00:00Z',
      not_a_column: 'ignored',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: s.manager.id,
      display_name: 'Renamed Manager',
      bio: 'Tiki-taka forever.',
      locale: 'es',
      favourite_club_id: 2,
      role: 'manager',
      budget: 100_000_000,
      email: s.manager.email,
      username: s.username,
    });
    const { rows } = await db().query('SELECT role, budget, password_hash FROM managers WHERE id = $1', [s.manager.id]);
    expect(rows[0]).toEqual({ role: 'manager', budget: 100_000_000, password_hash: hashPassword(s.password) });
  });

  it('ignores a body with no editable fields', async () => {
    const s = await registerManager(app);
    const res = await request(app).patch('/api/me').set(bearer(s.token)).send({ role: 'admin', toString: 'x' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: s.manager.id, role: 'manager', budget: 100_000_000 });
  });

  it('validates values', async () => {
    const s = await registerManager(app);
    for (const body of [
      { locale: 'de' },
      { favourite_club_id: 9999 },
      { display_name: '' },
      { bio: 'x'.repeat(501) },
      { budget: -1 },
      { budget: 1.5 },
      { budget: '1000' },
      { budget: null },
      { budget: 2 ** 60 },
    ]) {
      const res = await request(app).patch('/api/me').set(bearer(s.token)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });
});
