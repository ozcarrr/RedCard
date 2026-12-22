import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { MAX_OFFER_AMOUNT, MAX_PENDING_OFFERS } from '../src/routes/offers.ts';
import { bearer, db, makeApp, registerManager } from './helpers.ts';

const app = makeApp();
const START_BUDGET = 100_000_000;

type Mgr = Awaited<ReturnType<typeof registerManager>>;

async function budgetOf(managerId: number): Promise<number> {
  const { rows } = await db().query('SELECT budget FROM managers WHERE id = $1', [managerId]);
  return rows[0].budget;
}
async function setBudget(managerId: number, budget: number): Promise<void> {
  await db().query('UPDATE managers SET budget = $1 WHERE id = $2', [budget, managerId]);
}
async function squadPlayerIds(managerId: number): Promise<number[]> {
  const { rows } = await db().query(
    'SELECT sp.player_id FROM squad_players sp JOIN squads s ON s.id = sp.squad_id WHERE s.manager_id = $1 ORDER BY 1',
    [managerId],
  );
  return rows.map((r) => r.player_id);
}
async function offerStatus(id: number): Promise<string> {
  const { rows } = await db().query('SELECT status FROM transfer_offers WHERE id = $1', [id]);
  return rows[0].status;
}

/**
 * A buyer-side accept failure: the seller gets only the generic OFFER_UNAVAILABLE,
 * the offer is expired, and only the bidder can read the specific reason.
 */
async function expectUnavailable(
  res: request.Response,
  offerId: number,
  seller: Mgr,
  buyer: Mgr,
  reason: 'BUYER_HAS_PLAYER' | 'BUYER_SQUAD_FULL' | 'INSUFFICIENT_BUDGET',
): Promise<void> {
  expect(res.status).toBe(409);
  expect(res.body.error.code).toBe('OFFER_UNAVAILABLE');
  expect(JSON.stringify(res.body)).not.toContain(reason);
  expect(await offerStatus(offerId)).toBe('expired');

  const asSeller = await request(app).get(`/api/offers/${offerId}`).set(bearer(seller.token));
  expect(asSeller.status).toBe(200);
  expect(asSeller.body.status).toBe('expired');
  expect(asSeller.body).not.toHaveProperty('decline_reason');
  const inbox = await request(app).get('/api/offers?box=in&status=expired').set(bearer(seller.token));
  const inItem = inbox.body.items.find((o: { id: number }) => o.id === offerId);
  expect(inItem).toBeDefined();
  expect(inItem).not.toHaveProperty('decline_reason');

  const asBuyer = await request(app).get(`/api/offers/${offerId}`).set(bearer(buyer.token));
  expect(asBuyer.body).toMatchObject({ status: 'expired', decline_reason: reason });
  const outbox = await request(app).get('/api/offers?box=out&status=expired').set(bearer(buyer.token));
  expect(outbox.body.items.find((o: { id: number }) => o.id === offerId)).toMatchObject({ decline_reason: reason });
}

const handedOut = new Set<number>();

/** A player who is in nobody's squad and not on the market. */
async function unownedPlayer(): Promise<number> {
  const { rows } = await db().query(
    `SELECT p.id FROM players p
      WHERE NOT EXISTS (SELECT 1 FROM squad_players sp WHERE sp.player_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM transfer_listings t WHERE t.player_id = p.id)
        AND p.id <> ALL($1::int[])
      ORDER BY p.id DESC LIMIT 1`,
    [[...handedOut]],
  );
  const id = rows[0].id as number;
  handedOut.add(id);
  return id;
}

/** Puts a player straight into a manager's squad (squad membership is normally bought). */
async function give(manager: Mgr, playerId?: number): Promise<number> {
  const pid = playerId ?? (await unownedPlayer());
  await db().query(
    'INSERT INTO squad_players (squad_id, player_id) SELECT id, $2 FROM squads WHERE manager_id = $1',
    [manager.manager.id, pid],
  );
  return pid;
}

function offer(m: Mgr, payload: Record<string, unknown>) {
  return request(app).post('/api/offers').set(bearer(m.token)).send(payload);
}
function act(m: Mgr, id: number, action: 'accept' | 'reject' | 'withdraw') {
  return request(app).post(`/api/offers/${id}/${action}`).set(bearer(m.token));
}

describe('POST /api/offers/:id/accept — happy path', () => {
  it('moves the player and the money, and both sides see the offer', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pid = await give(seller);

    const elig = await request(app).get(`/api/offers/players/${pid}`).set(bearer(buyer.token));
    expect(elig.status).toBe(200);
    expect(elig.body).toMatchObject({ player_id: pid, in_my_squad: false, pending_offer: null });
    expect(elig.body.owners).toEqual([
      { id: seller.manager.id, username: seller.username, display_name: expect.any(String) },
    ]);

    const made = await offer(buyer, { player_id: pid, amount: 5_000_000, message: '  Fancy a deal?  ' });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      player: { id: pid },
      from_manager: { id: buyer.manager.id },
      to_manager: { id: seller.manager.id },
      amount: 5_000_000,
      message: 'Fancy a deal?',
      status: 'pending',
      decided_at: null,
    });
    expect(Object.keys(made.body.from_manager).sort()).toEqual(['display_name', 'id', 'username']);
    const id = made.body.id as number;

    const inbox = await request(app).get('/api/offers?box=in').set(bearer(seller.token));
    expect(inbox.status).toBe(200);
    expect(inbox.body).toMatchObject({ total: 1, page: 1 });
    expect(inbox.body.items[0].id).toBe(id);
    const outbox = await request(app).get('/api/offers?box=out&status=pending').set(bearer(buyer.token));
    expect(outbox.body.items.map((o: { id: number }) => o.id)).toEqual([id]);
    expect((await request(app).get('/api/offers?box=out').set(bearer(seller.token))).body.total).toBe(0);
    expect((await request(app).get('/api/offers/summary').set(bearer(seller.token))).body).toEqual({
      pending_in: 1,
      pending_out: 0,
    });
    expect((await request(app).get(`/api/offers/players/${pid}`).set(bearer(buyer.token))).body.pending_offer.id).toBe(id);

    const res = await act(seller, id, 'accept');
    expect(res.status).toBe(200);
    expect(res.body.offer).toMatchObject({ id, status: 'accepted', decided_at: expect.any(String) });
    expect(res.body.budget).toBe(START_BUDGET + 5_000_000);
    expect(await budgetOf(seller.manager.id)).toBe(START_BUDGET + 5_000_000);
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET - 5_000_000);
    expect(await squadPlayerIds(seller.manager.id)).toEqual([]);
    expect(await squadPlayerIds(buyer.manager.id)).toEqual([pid]);

    const again = await act(seller, id, 'accept');
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('OFFER_NOT_PENDING');
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET - 5_000_000);
  });
});

describe('POST /api/offers — validation', () => {
  it('requires login', async () => {
    expect((await request(app).post('/api/offers').send({ player_id: 1, amount: 1 })).status).toBe(401);
    expect((await request(app).get('/api/offers')).status).toBe(401);
    expect((await request(app).post('/api/offers/1/accept')).status).toBe(401);
  });

  it('rejects bad amounts, player ids and messages', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pid = await give(seller);
    const amounts: unknown[] = [1.5, -0.5, 0.1, '100', '1e6', 1e11, MAX_OFFER_AMOUNT + 1, 2 ** 53, null, true, [], {}];
    for (const amount of amounts) {
      const res = await offer(buyer, { player_id: pid, amount });
      expect(res.status, JSON.stringify(amount)).toBe(400);
      expect(res.body.error.code, JSON.stringify(amount)).toBe('VALIDATION_ERROR');
    }
    const noAmount = await offer(buyer, { player_id: pid });
    expect(noAmount.body.error.code).toBe('VALIDATION_ERROR');
    for (const player_id of [undefined, 0, -1, 'abc', 1.5]) {
      const res = await offer(buyer, { player_id, amount: 1000 });
      expect(res.status, String(player_id)).toBe(400);
    }
    expect((await offer(buyer, { player_id: 999_999, amount: 1000 })).status).toBe(404);
    expect((await offer(buyer, { player_id: pid, amount: 1000, message: 'x'.repeat(281) })).status).toBe(400);
    expect((await offer(buyer, { player_id: pid, amount: 1000, message: 42 })).status).toBe(400);
    expect((await offer(buyer, { player_id: pid, amount: 1000, to_manager_id: 'x' })).status).toBe(400);
    expect((await request(app).post('/api/offers').set(bearer(buyer.token)).send([1])).status).toBe(400);

    // More than the current budget.
    const broke = await offer(buyer, { player_id: pid, amount: START_BUDGET + 1 });
    expect(broke.status).toBe(400);
    expect(broke.body.error.code).toBe('INSUFFICIENT_BUDGET');

    // Edges that are fine: exactly the whole budget, a 280-character message.
    const ok = await offer(buyer, { player_id: pid, amount: START_BUDGET, message: 'y'.repeat(280) });
    expect(ok.status).toBe(201);
    expect(ok.body.message).toHaveLength(280);
    const { rows } = await db().query('SELECT count(*)::int AS n FROM transfer_offers WHERE from_manager_id = $1', [
      buyer.manager.id,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('rejects control characters in the message but keeps newlines', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pid = await give(seller);
    for (const message of ['a\u0000b', 'bell\u0007', 'tab\tinside', 'cr\rlf', 'esc\u001b[31mred', 'del\u007f', 'x\u001fy']) {
      const res = await offer(buyer, { player_id: pid, amount: 1000, message });
      expect(res.status, JSON.stringify(message)).toBe(400);
      expect(res.body.error.code, JSON.stringify(message)).toBe('VALIDATION_ERROR');
    }
    const ok = await offer(buyer, { player_id: pid, amount: 1000, message: 'Line one\nLine two' });
    expect(ok.status).toBe(201);
    expect(ok.body.message).toBe('Line one\nLine two');
  });

  it('refuses offers for your own player and for unowned players', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pid = await give(seller);

    const own = await offer(seller, { player_id: pid, amount: 1000 });
    expect(own.status).toBe(400);
    expect(own.body.error.code).toBe('OWN_PLAYER');
    expect((await request(app).get(`/api/offers/players/${pid}`).set(bearer(seller.token))).body).toMatchObject({
      in_my_squad: true,
      owners: [],
    });

    // Also in the bidder's squad (squads can share players): still "own".
    await give(buyer, pid);
    expect((await offer(buyer, { player_id: pid, amount: 1000 })).body.error.code).toBe('OWN_PLAYER');

    const unowned = await unownedPlayer();
    const res = await offer(buyer, { player_id: unowned, amount: 1000 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PLAYER_NOT_OWNED');
  });

  it('keeps private squads private unless the player is listed', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pid = await give(seller);
    await db().query('UPDATE squads SET is_private = true WHERE manager_id = $1', [seller.manager.id]);

    expect((await request(app).get(`/api/offers/players/${pid}`).set(bearer(buyer.token))).body.owners).toEqual([]);
    const hidden = await offer(buyer, { player_id: pid, amount: 1000 });
    expect(hidden.status).toBe(400);
    expect(hidden.body.error.code).toBe('PLAYER_NOT_OWNED');
    const named = await offer(buyer, { player_id: pid, amount: 1000, to_manager_id: seller.manager.id });
    expect(named.body.error.code).toBe('PLAYER_NOT_OWNED');

    const listed = await request(app)
      .post('/api/transfers')
      .set(bearer(seller.token))
      .send({ player_id: pid, asking_price: 9_000_000 });
    expect(listed.status).toBe(201);
    const res = await offer(buyer, { player_id: pid, amount: 7_000_000 });
    expect(res.status).toBe(201);
    expect(res.body.to_manager.id).toBe(seller.manager.id);
  });

  it('asks which owner when several managers have the player', async () => {
    const [s1, s2, buyer] = await Promise.all([registerManager(app), registerManager(app), registerManager(app)]);
    const pid = await give(s1);
    await give(s2, pid);

    const elig = await request(app).get(`/api/offers/players/${pid}`).set(bearer(buyer.token));
    expect(elig.body.owners.map((o: { id: number }) => o.id)).toEqual(
      [s1.manager.id, s2.manager.id].sort((x, y) => x - y),
    );

    const ambiguous = await offer(buyer, { player_id: pid, amount: 1000 });
    expect(ambiguous.status).toBe(400);
    expect(ambiguous.body.error.code).toBe('OWNER_REQUIRED');
    const wrong = await offer(buyer, { player_id: pid, amount: 1000, to_manager_id: buyer.manager.id });
    expect(wrong.body.error.code).toBe('NOT_PLAYER_OWNER');

    const res = await offer(buyer, { player_id: pid, amount: 1000, to_manager_id: s2.manager.id });
    expect(res.status).toBe(201);
    expect(res.body.to_manager.id).toBe(s2.manager.id);

    // One pending offer per player and bidder, whoever it was made to.
    const dup = await offer(buyer, { player_id: pid, amount: 2000, to_manager_id: s1.manager.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('OFFER_ALREADY_PENDING');
    expect((await act(buyer, res.body.id, 'withdraw')).status).toBe(200);
    expect((await offer(buyer, { player_id: pid, amount: 2000, to_manager_id: s1.manager.id })).status).toBe(201);
  });

  it(`caps pending outgoing offers at ${MAX_PENDING_OFFERS}`, async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pids: number[] = [];
    for (let i = 0; i <= MAX_PENDING_OFFERS; i++) pids.push(await give(seller));
    const ids: number[] = [];
    for (const pid of pids.slice(0, MAX_PENDING_OFFERS)) {
      const res = await offer(buyer, { player_id: pid, amount: 1000 });
      expect(res.status).toBe(201);
      ids.push(res.body.id);
    }
    const over = await offer(buyer, { player_id: pids[MAX_PENDING_OFFERS], amount: 1000 });
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('OFFER_LIMIT_REACHED');
    expect((await request(app).get('/api/offers/summary').set(bearer(buyer.token))).body.pending_out).toBe(
      MAX_PENDING_OFFERS,
    );

    // Concurrent attempts can't sneak past the cap either.
    const burst = await Promise.all(
      [0, 1, 2].map(() => offer(buyer, { player_id: pids[MAX_PENDING_OFFERS], amount: 1000 })),
    );
    expect(burst.map((r) => r.status)).toEqual([409, 409, 409]);

    // Decided offers don't count.
    expect((await act(seller, ids[0]!, 'reject')).status).toBe(200);
    expect((await offer(buyer, { player_id: pids[MAX_PENDING_OFFERS], amount: 1000 })).status).toBe(201);
  });
});

describe('who may act on an offer', () => {
  it('only the owner accepts/rejects, only the bidder withdraws, everyone else gets 404', async () => {
    const [seller, buyer, stranger] = await Promise.all([
      registerManager(app),
      registerManager(app),
      registerManager(app),
    ]);
    const pid = await give(seller);
    const made = await offer(buyer, { player_id: pid, amount: 3_000_000 });
    const id = made.body.id as number;

    for (const action of ['accept', 'reject', 'withdraw'] as const) {
      const res = await act(stranger, id, action);
      expect(res.status, action).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect((await request(app).get(`/api/offers/${id}`).set(bearer(stranger.token))).status).toBe(404);
    expect((await request(app).get(`/api/offers/${id}`).set(bearer(buyer.token))).status).toBe(200);
    expect((await request(app).get(`/api/offers/${id}`).set(bearer(seller.token))).status).toBe(200);
    for (const box of ['in', 'out']) {
      expect((await request(app).get(`/api/offers?box=${box}`).set(bearer(stranger.token))).body.total).toBe(0);
    }
    for (const action of ['accept', 'reject', 'withdraw'] as const) {
      expect((await act(seller, 999_999, action)).status).toBe(404);
      expect((await request(app).post(`/api/offers/abc/${action}`).set(bearer(seller.token))).status).toBe(404);
    }

    expect((await act(buyer, id, 'accept')).status).toBe(403);
    expect((await act(buyer, id, 'reject')).status).toBe(403);
    expect((await act(seller, id, 'withdraw')).status).toBe(403);
    expect(await offerStatus(id)).toBe('pending');
    expect(await squadPlayerIds(buyer.manager.id)).toEqual([]);
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET);

    const rejected = await act(seller, id, 'reject');
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({ id, status: 'rejected', decided_at: expect.any(String) });
    for (const [who, action] of [
      [seller, 'accept'],
      [seller, 'reject'],
      [buyer, 'withdraw'],
    ] as const) {
      const res = await act(who, id, action);
      expect(res.status, action).toBe(409);
      expect(res.body.error.code).toBe('OFFER_NOT_PENDING');
    }

    const second = await offer(buyer, { player_id: pid, amount: 3_500_000 });
    expect(second.status).toBe(201);
    const withdrawn = await act(buyer, second.body.id, 'withdraw');
    expect(withdrawn.body.status).toBe('withdrawn');
    const late = await act(seller, second.body.id, 'accept');
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('OFFER_NOT_PENDING');
    expect(await squadPlayerIds(seller.manager.id)).toEqual([pid]);
  });

  it('validates the list filters', async () => {
    const m = await registerManager(app);
    expect((await request(app).get('/api/offers?box=all').set(bearer(m.token))).status).toBe(400);
    expect((await request(app).get('/api/offers?status=open').set(bearer(m.token))).status).toBe(400);
    expect((await request(app).get('/api/offers?status=expired&box=out').set(bearer(m.token))).status).toBe(200);
  });
});

describe('accept-time checks', () => {
  it('refuses when the buyer has spent the money elsewhere since offering', async () => {
    const [s1, s2, buyer] = await Promise.all([registerManager(app), registerManager(app), registerManager(app)]);
    const p1 = await give(s1);
    const p2 = await give(s2);
    const o1 = await offer(buyer, { player_id: p1, amount: 60_000_000 });
    const o2 = await offer(buyer, { player_id: p2, amount: 60_000_000 });
    expect([o1.status, o2.status]).toEqual([201, 201]);

    expect((await act(s1, o1.body.id, 'accept')).status).toBe(200);
    const res = await act(s2, o2.body.id, 'accept');
    await expectUnavailable(res, o2.body.id, s2, buyer, 'INSUFFICIENT_BUDGET');
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET - 60_000_000);
    expect(await budgetOf(s2.manager.id)).toBe(START_BUDGET);
    expect(await squadPlayerIds(s2.manager.id)).toEqual([p2]);
    expect(await squadPlayerIds(buyer.manager.id)).toEqual([p1]);
  });

  it('expires the offer when the buyer got the player some other way', async () => {
    const [s1, s2, buyer] = await Promise.all([registerManager(app), registerManager(app), registerManager(app)]);
    const pid = await give(s1);
    await give(s2, pid);
    const made = await offer(buyer, { player_id: pid, amount: 1_000_000, to_manager_id: s1.manager.id });
    await give(buyer, pid);
    const res = await act(s1, made.body.id, 'accept');
    await expectUnavailable(res, made.body.id, s1, buyer, 'BUYER_HAS_PLAYER');
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET);
    expect(await squadPlayerIds(s1.manager.id)).toEqual([pid]);
  });

  it('expires the offer when the seller no longer has the player', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pid = await give(seller);
    const made = await offer(buyer, { player_id: pid, amount: 1_000_000 });
    // Removed without going through the API (which expires offers itself, see below).
    await db().query(
      'DELETE FROM squad_players sp USING squads s WHERE sp.squad_id = s.id AND s.manager_id = $1 AND sp.player_id = $2',
      [seller.manager.id, pid],
    );

    const res = await act(seller, made.body.id, 'accept');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PLAYER_MOVED');
    expect(await offerStatus(made.body.id)).toBe('expired');
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET);
    expect(await budgetOf(seller.manager.id)).toBe(START_BUDGET);
  });

  it('releasing a player expires the pending offers to the seller for it', async () => {
    const [seller, other, buyer, b2] = await Promise.all([
      registerManager(app),
      registerManager(app),
      registerManager(app),
      registerManager(app),
    ]);
    const pid = await give(seller);
    const keep = await give(seller);
    await give(other, pid);
    const made = await offer(buyer, { player_id: pid, amount: 1_000_000, to_manager_id: seller.manager.id });
    const forKeep = await offer(buyer, { player_id: keep, amount: 1_000_000 });
    const toOther = await offer(b2, { player_id: pid, amount: 1_000_000, to_manager_id: other.manager.id });
    expect([made.status, forKeep.status, toOther.status]).toEqual([201, 201, 201]);

    const { rows } = await db().query('SELECT id FROM squads WHERE manager_id = $1', [seller.manager.id]);
    const released = await request(app)
      .put(`/api/squads/${rows[0].id}`)
      .set(bearer(seller.token))
      .send({ player_ids: [keep] });
    expect(released.status).toBe(200);

    expect(await offerStatus(made.body.id)).toBe('expired');
    expect(await offerStatus(forKeep.body.id)).toBe('pending'); // still in the squad
    expect(await offerStatus(toOther.body.id)).toBe('pending'); // another owner
    const summary = await request(app).get('/api/offers/summary').set(bearer(seller.token));
    expect(summary.body.pending_in).toBe(1);
    const res = await act(seller, made.body.id, 'accept');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OFFER_NOT_PENDING');
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET);
  });

  it('selling a player on the market expires the pending offers to the seller for it', async () => {
    const [seller, bidder, shopper] = await Promise.all([registerManager(app), registerManager(app), registerManager(app)]);
    const pid = await give(seller);
    const listing = await request(app)
      .post('/api/transfers')
      .set(bearer(seller.token))
      .send({ player_id: pid, asking_price: 8_000_000 });
    expect(listing.status).toBe(201);
    const made = await offer(bidder, { player_id: pid, amount: 6_000_000 });
    expect(made.status).toBe(201);

    const buy = await request(app).post(`/api/transfers/${listing.body.id}/buy`).set(bearer(shopper.token));
    expect(buy.status).toBe(200);
    expect(await offerStatus(made.body.id)).toBe('expired');
    expect((await request(app).get('/api/offers/summary').set(bearer(seller.token))).body.pending_in).toBe(0);
    const res = await act(seller, made.body.id, 'accept');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OFFER_NOT_PENDING');
    expect(await squadPlayerIds(shopper.manager.id)).toEqual([pid]);
    expect(await budgetOf(bidder.manager.id)).toBe(START_BUDGET);
  });

  it('expires the offer when the buyer squad is full', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const pid = await give(seller);
    const made = await offer(buyer, { player_id: pid, amount: 1_000 });
    for (let i = 0; i < 15; i++) await give(buyer);
    const res = await act(seller, made.body.id, 'accept');
    await expectUnavailable(res, made.body.id, seller, buyer, 'BUYER_SQUAD_FULL');
    expect(await squadPlayerIds(seller.manager.id)).toEqual([pid]);

    // A full squad can't make new offers either.
    const another = await give(seller);
    const refused = await offer(buyer, { player_id: another, amount: 1_000 });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('SQUAD_FULL');
  });

  it('expires the other offers to the seller and withdraws their listing', async () => {
    const [seller, other, a, b, c, d] = (await Promise.all(
      Array.from({ length: 6 }, () => registerManager(app)),
    )) as [Mgr, Mgr, Mgr, Mgr, Mgr, Mgr];
    const pid = await give(seller);
    await give(other, pid); // another manager also has this player
    const listing = await request(app)
      .post('/api/transfers')
      .set(bearer(seller.token))
      .send({ player_id: pid, asking_price: 50_000_000 });
    expect(listing.status).toBe(201);

    const to = seller.manager.id;
    const oa = await offer(a, { player_id: pid, amount: 4_000_000, to_manager_id: to });
    const ob = await offer(b, { player_id: pid, amount: 3_000_000, to_manager_id: to });
    const oc = await offer(c, { player_id: pid, amount: 2_000_000, to_manager_id: to });
    const od = await offer(d, { player_id: pid, amount: 2_000_000, to_manager_id: other.manager.id });
    expect([oa, ob, oc, od].map((r) => r.status)).toEqual([201, 201, 201, 201]);

    expect((await act(seller, oa.body.id, 'accept')).status).toBe(200);
    expect(await offerStatus(ob.body.id)).toBe('expired');
    expect(await offerStatus(oc.body.id)).toBe('expired');
    expect(await offerStatus(od.body.id)).toBe('pending'); // `other` still has the player
    const { rows } = await db().query('SELECT status FROM transfer_listings WHERE id = $1', [listing.body.id]);
    expect(rows[0].status).toBe('withdrawn');
    const late = await act(seller, ob.body.id, 'accept');
    expect(late.body.error.code).toBe('OFFER_NOT_PENDING');
    expect(await budgetOf(b.manager.id)).toBe(START_BUDGET);
  });
});

describe('concurrency', () => {
  it('two concurrent accepts of different offers for the same player: exactly one wins', async () => {
    for (let round = 0; round < 3; round++) {
      const [seller, a, b] = await Promise.all([registerManager(app), registerManager(app), registerManager(app)]);
      const pid = await give(seller);
      const oa = await offer(a, { player_id: pid, amount: 10_000_000 });
      const ob = await offer(b, { player_id: pid, amount: 12_000_000 });

      const [ra, rb] = await Promise.all([act(seller, oa.body.id, 'accept'), act(seller, ob.body.id, 'accept')]);
      expect([ra.status, rb.status].sort()).toEqual([200, 409]);
      const loser = ra.status === 409 ? ra : rb;
      expect(loser.body.error.code).toBe('OFFER_NOT_PENDING');
      const [winner, winAmount] = ra.status === 200 ? [a, 10_000_000] : [b, 12_000_000];
      const losingBuyer = winner === a ? b : a;

      expect(await squadPlayerIds(seller.manager.id)).toEqual([]);
      expect(await squadPlayerIds(winner.manager.id)).toEqual([pid]);
      expect(await squadPlayerIds(losingBuyer.manager.id)).toEqual([]);
      expect(await budgetOf(seller.manager.id)).toBe(START_BUDGET + winAmount);
      expect(await budgetOf(winner.manager.id)).toBe(START_BUDGET - winAmount);
      expect(await budgetOf(losingBuyer.manager.id)).toBe(START_BUDGET);
      expect(await offerStatus((winner === a ? ob : oa).body.id)).toBe('expired');
    }
  });

  // Whether the buyer can be overdrawn is the `race-bid-budget` challenge (test/exploits); this
  // checks what must hold either way.
  it('concurrent accepts for the same buyer create no money and sell each player once', async () => {
    const buyer = await registerManager(app);
    const sellers = await Promise.all(Array.from({ length: 4 }, () => registerManager(app)));
    const offers: number[] = [];
    for (const s of sellers) {
      const res = await offer(buyer, { player_id: await give(s), amount: 70_000_000 });
      expect(res.status).toBe(201);
      offers.push(res.body.id);
    }

    const results = await Promise.all(sellers.map((s, i) => act(s, offers[i]!, 'accept')));
    const accepted = results.filter((r) => r.status === 200).length;
    expect(accepted).toBeGreaterThanOrEqual(1);
    for (const r of results.filter((x) => x.status !== 200)) {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('OFFER_UNAVAILABLE');
    }
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET - accepted * 70_000_000);
    expect(await squadPlayerIds(buyer.manager.id)).toHaveLength(accepted);
    const credited = await Promise.all(sellers.map((s) => budgetOf(s.manager.id)));
    expect(credited.filter((v) => v === START_BUDGET + 70_000_000)).toHaveLength(accepted);
    expect(credited.filter((v) => v === START_BUDGET)).toHaveLength(4 - accepted);
  });

  it('concurrent accepts of the same offer: it is accepted once', async () => {
    const [seller, buyer] = await Promise.all([registerManager(app), registerManager(app)]);
    const made = await offer(buyer, { player_id: await give(seller), amount: 70_000_000 });
    const results = await Promise.all([1, 2, 3].map(() => act(seller, made.body.id, 'accept')));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect(await offerStatus(made.body.id)).toBe('accepted');
    expect(await budgetOf(buyer.manager.id)).toBe(START_BUDGET - 70_000_000);
    expect(await budgetOf(seller.manager.id)).toBe(START_BUDGET + 70_000_000);
  });

  it('an accept racing a market purchase of the same listed player does not deadlock or double-sell', async () => {
    const [seller, bidder, shopper] = await Promise.all([
      registerManager(app),
      registerManager(app),
      registerManager(app),
    ]);
    const pid = await give(seller);
    const listing = await request(app)
      .post('/api/transfers')
      .set(bearer(seller.token))
      .send({ player_id: pid, asking_price: 8_000_000 });
    const made = await offer(bidder, { player_id: pid, amount: 6_000_000 });

    const [accept, buy] = await Promise.all([
      act(seller, made.body.id, 'accept'),
      request(app).post(`/api/transfers/${listing.body.id}/buy`).set(bearer(shopper.token)),
    ]);
    expect([accept.status, buy.status]).toContain(200);
    expect(accept.status === 200 && buy.status === 200).toBe(false);
    const owners = [
      ...(await squadPlayerIds(bidder.manager.id)),
      ...(await squadPlayerIds(shopper.manager.id)),
      ...(await squadPlayerIds(seller.manager.id)),
    ];
    expect(owners).toEqual([pid]);
    const total =
      (await budgetOf(seller.manager.id)) + (await budgetOf(bidder.manager.id)) + (await budgetOf(shopper.manager.id));
    expect(total).toBe(3 * START_BUDGET);
  });
});
