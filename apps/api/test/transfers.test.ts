import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { bearer, db, login, makeApp, registerManager } from './helpers.ts';

const app = makeApp();

async function budgetOf(managerId: number): Promise<number> {
  const { rows } = await db().query('SELECT budget FROM managers WHERE id = $1', [managerId]);
  return rows[0].budget;
}
async function squadPlayerIds(managerId: number): Promise<number[]> {
  const { rows } = await db().query(
    'SELECT sp.player_id FROM squad_players sp JOIN squads s ON s.id = sp.squad_id WHERE s.manager_id = $1',
    [managerId],
  );
  return rows.map((r) => r.player_id);
}

describe('GET /api/transfers', () => {
  it('lists open listings with player and seller summary', async () => {
    const res = await request(app).get('/api/transfers?status=open');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(res.body.items.length);
    expect(res.body.items.length).toBeGreaterThan(0);
    for (const l of res.body.items) {
      expect(l.status).toBe('open');
      expect(l.player).toMatchObject({ id: expect.any(Number), display_name: expect.any(String) });
      if (l.seller) expect(Object.keys(l.seller).sort()).toEqual(['display_name', 'id', 'username']);
    }
    expect((await request(app).get('/api/transfers?status=bogus')).status).toBe(400);
  });
});

describe('POST /api/transfers/:id/buy', () => {
  it('buys a club listing: budget deducted, player added, listing sold, double-buy fails', async () => {
    const buyer = await registerManager(app);
    const { rows } = await db().query(
      `SELECT id, player_id, asking_price FROM transfer_listings
        WHERE status = 'open' AND seller_manager_id IS NULL ORDER BY asking_price LIMIT 1`,
    );
    const listing = rows[0];

    const res = await request(app).post(`/api/transfers/${listing.id}/buy`).set(bearer(buyer.token));
    expect(res.status).toBe(200);
    expect(res.body.budget).toBe(100_000_000 - listing.asking_price);
    expect(res.body.listing).toMatchObject({ id: listing.id, status: 'sold', buyer: { id: buyer.manager.id } });
    expect(await budgetOf(buyer.manager.id)).toBe(100_000_000 - listing.asking_price);
    expect(await squadPlayerIds(buyer.manager.id)).toEqual([listing.player_id]);

    const again = await request(app).post(`/api/transfers/${listing.id}/buy`).set(bearer(buyer.token));
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('LISTING_NOT_OPEN');
    expect(await budgetOf(buyer.manager.id)).toBe(100_000_000 - listing.asking_price);
  });

  it('buys from another manager: money and player move between them', async () => {
    const buyer = await registerManager(app);
    const { rows } = await db().query(
      `SELECT id, player_id, seller_manager_id, asking_price FROM transfer_listings
        WHERE status = 'open' AND seller_manager_id IS NOT NULL ORDER BY id LIMIT 1`,
    );
    const listing = rows[0];
    const sellerBefore = await budgetOf(listing.seller_manager_id);

    const res = await request(app).post(`/api/transfers/${listing.id}/buy`).set(bearer(buyer.token));
    expect(res.status).toBe(200);
    expect(await budgetOf(listing.seller_manager_id)).toBe(sellerBefore + listing.asking_price);
    expect(await squadPlayerIds(listing.seller_manager_id)).not.toContain(listing.player_id);
    expect(await squadPlayerIds(buyer.manager.id)).toContain(listing.player_id);
  });

  it('refuses when the budget is too small', async () => {
    const buyer = await registerManager(app);
    await db().query('UPDATE managers SET budget = 1000 WHERE id = $1', [buyer.manager.id]);
    const { rows } = await db().query(`SELECT id FROM transfer_listings WHERE status = 'open' ORDER BY id LIMIT 1`);
    const res = await request(app).post(`/api/transfers/${rows[0].id}/buy`).set(bearer(buyer.token));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INSUFFICIENT_FUNDS');
    expect(await budgetOf(buyer.manager.id)).toBe(1000);
    expect(await squadPlayerIds(buyer.manager.id)).toEqual([]);
  });

  it('only one of two concurrent buyers wins (row locks)', async () => {
    const [a, b] = await Promise.all([registerManager(app), registerManager(app)]);
    const { rows } = await db().query(
      `SELECT id, asking_price FROM transfer_listings WHERE status = 'open' AND seller_manager_id IS NULL ORDER BY id LIMIT 1`,
    );
    const [ra, rb] = await Promise.all([
      request(app).post(`/api/transfers/${rows[0].id}/buy`).set(bearer(a.token)),
      request(app).post(`/api/transfers/${rows[0].id}/buy`).set(bearer(b.token)),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const spent = 200_000_000 - (await budgetOf(a.manager.id)) - (await budgetOf(b.manager.id));
    expect(spent).toBe(rows[0].asking_price);
  });

  it('requires login and 404s unknown listings', async () => {
    expect((await request(app).post('/api/transfers/1/buy')).status).toBe(401);
    const s = await registerManager(app);
    expect((await request(app).post('/api/transfers/99999/buy').set(bearer(s.token))).status).toBe(404);
  });
});

describe('POST /api/transfers (sell) and DELETE (withdraw)', () => {
  it('lists an own player, which another manager can then buy', async () => {
    const seller = await login(app, 'skipper_hannah'); // id 7
    const [playerId] = (await squadPlayerIds(7)).filter((id) => id !== 460); // 460 is already listed in the seed
    const listed = await request(app)
      .post('/api/transfers')
      .set(bearer(seller.token))
      .send({ player_id: playerId, asking_price: 1_234_567 });
    expect(listed.status).toBe(201);
    expect(listed.body).toMatchObject({ status: 'open', asking_price: 1_234_567, seller: { id: 7 } });

    const dup = await request(app).post('/api/transfers').set(bearer(seller.token)).send({ player_id: playerId, asking_price: 5 });
    expect(dup.status).toBe(409);

    const own = await request(app).post(`/api/transfers/${listed.body.id}/buy`).set(bearer(seller.token));
    expect(own.status).toBe(400);
    expect(own.body.error.code).toBe('CANNOT_BUY_OWN');

    const buyer = await registerManager(app);
    const bought = await request(app).post(`/api/transfers/${listed.body.id}/buy`).set(bearer(buyer.token));
    expect(bought.status).toBe(200);
    expect(await squadPlayerIds(7)).not.toContain(playerId);
  });

  it('refuses to list players you do not own or with bad prices', async () => {
    const s = await registerManager(app);
    const notOwned = await request(app).post('/api/transfers').set(bearer(s.token)).send({ player_id: 1, asking_price: 100 });
    expect(notOwned.status).toBe(400);
    expect(notOwned.body.error.code).toBe('PLAYER_NOT_IN_SQUAD');
    const seller = await login(app, 'rhys.thackeray');
    const [pid] = await squadPlayerIds(6);
    for (const asking_price of [0, -5, 1.5, '100', 1e11]) {
      const res = await request(app).post('/api/transfers').set(bearer(seller.token)).send({ player_id: pid, asking_price });
      expect(res.status, String(asking_price)).toBe(400);
    }
  });

  it('withdraws an own open listing only', async () => {
    const seller = await login(app, 'carmeni98'); // id 5, seed listing 18 is theirs
    const other = await registerManager(app);
    expect((await request(app).delete('/api/transfers/18').set(bearer(other.token))).status).toBe(403);
    const res = await request(app).delete('/api/transfers/18').set(bearer(seller.token));
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('withdrawn');
    expect((await request(app).delete('/api/transfers/18').set(bearer(seller.token))).status).toBe(409);
  });
});
