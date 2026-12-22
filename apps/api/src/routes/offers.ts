// /api/offers: transfer bids and offers between managers (v0.3 "Matchday").
//
// A manager offers money for a player in another manager's squad, listed on the
// market or not. The owner (to_manager) accepts or rejects; the bidder
// (from_manager) can withdraw while the offer is pending. Players in no squad are
// sold by their club through the transfer market (/api/transfers) instead.
//
// When the seller accepts but the deal fails because of the BUYER (already has the
// player, squad full, budget too small), the seller only gets a generic 409
// OFFER_UNAVAILABLE and the offer is expired: the specific cause, which would leak
// the buyer's budget and squad to the seller, is kept in `decline_reason` and shown
// to the bidder only.
//
// Squads may share players (a player can sit in several managers' squads), so an
// offer names the owner it is made to. Only owners whose squad is public, or who
// have the player listed on the market, can receive offers: offers must not reveal
// who owns what in a private squad.
//
// Locking (accept): open listings of the player by the seller → both manager rows
// (ordered by id) → the offer row → the buyer's squad row. Listings come first because POST
// /api/transfers/:id/buy locks listing → managers; managers before offers so two
// accepts for the same player queue on the seller's row instead of deadlocking on
// each other's offers. Deadlocks with other code paths are still possible in
// theory (e.g. a squad edit releasing the player at the same moment); PostgreSQL
// aborts one side and the transaction is retried.
import { Router, type Request } from 'express';
import type pg from 'pg';
import type { AppContext } from '../context.ts';
import { authenticatedByCookie, currentUser, requireAuth, requireAuthOrSessionCookie } from '../auth/middleware.ts';
import { isForeignOrigin } from '../auth/session-cookie.ts';
import { solve } from '../challenges/engine.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../http/errors.ts';
import { body, idParam, pagination, queryString, stringField, toPositiveInt } from '../http/params.ts';
import type { Queryable } from '../db/pool.ts';
import { managerRef } from './shapes.ts';
import { MAX_SQUAD_SIZE } from './squads.ts';
import { MAX_ASKING_PRICE } from './transfers.ts';

export const MAX_OFFER_AMOUNT = MAX_ASKING_PRICE;
export const MAX_PENDING_OFFERS = 10;
export const OFFER_MESSAGE_MAX = 280;

const OFFER_STATUSES = ['pending', 'accepted', 'rejected', 'withdrawn', 'expired'] as const;
type OfferStatus = (typeof OFFER_STATUSES)[number];
const BOXES = ['in', 'out'] as const;
/** Buyer-side causes an accept can fail on; stored in decline_reason, shown to the bidder only. */
type DeclineReason = 'BUYER_HAS_PLAYER' | 'BUYER_SQUAD_FULL' | 'INSUFFICIENT_BUDGET';

/** C0 control characters except \n, and DEL. */
const CONTROL_CHARS = /[\u0000-\u0009\u000B-\u001F\u007F]/;

const OFFER_SELECT = `SELECT o.id, o.amount, o.message, o.status, o.created_at, o.decided_at, o.decline_reason,
       p.id AS player_id, p.display_name AS player_display_name, p.position, p.overall, p.market_value,
       c.id AS club_id, c.slug AS club_slug, c.name AS club_name, c.short_name AS club_short_name,
       f.id AS from_id, f.username AS from_username, f.display_name AS from_display_name,
       tm.id AS to_id, tm.username AS to_username, tm.display_name AS to_display_name
  FROM transfer_offers o
  JOIN players p ON p.id = o.player_id
  JOIN clubs c ON c.id = p.club_id
  JOIN managers f ON f.id = o.from_manager_id
  JOIN managers tm ON tm.id = o.to_manager_id`;

interface OfferRow {
  id: number;
  amount: number;
  message: string | null;
  status: OfferStatus;
  created_at: Date;
  decided_at: Date | null;
  decline_reason: DeclineReason | null;
  player_id: number;
  player_display_name: string;
  position: string;
  overall: number;
  market_value: number;
  club_id: number;
  club_slug: string;
  club_name: string;
  club_short_name: string;
  from_id: number;
  from_username: string;
  from_display_name: string;
  to_id: number;
  to_username: string;
  to_display_name: string;
}

/** An offer as seen by `viewerId`: `decline_reason` is included for the bidder only. */
function offerJson(r: OfferRow, viewerId: number) {
  const json = {
    id: r.id,
    player: {
      id: r.player_id,
      display_name: r.player_display_name,
      position: r.position,
      overall: r.overall,
      market_value: r.market_value,
      club: { id: r.club_id, slug: r.club_slug, name: r.club_name, short_name: r.club_short_name },
    },
    from_manager: managerRef(r.from_id, r.from_username, r.from_display_name),
    to_manager: managerRef(r.to_id, r.to_username, r.to_display_name),
    amount: r.amount,
    message: r.message,
    status: r.status,
    created_at: r.created_at,
    decided_at: r.decided_at,
  };
  return r.from_id === viewerId ? { ...json, decline_reason: r.decline_reason } : json;
}

async function findOffer(db: Queryable, id: number, viewerId: number) {
  const { rows } = await db.query<OfferRow>(`${OFFER_SELECT} WHERE o.id = $1`, [id]);
  return rows[0] ? offerJson(rows[0], viewerId) : undefined;
}

/**
 * Managers other than `viewerId` who have the player in their squad and can take
 * offers for it: their squad is public, or they have it listed on the market.
 */
async function offerableOwners(db: Queryable, playerId: number, viewerId: number) {
  const { rows } = await db.query<{ id: number; username: string; display_name: string }>(
    `SELECT m.id, m.username, m.display_name
       FROM squad_players sp
       JOIN squads s ON s.id = sp.squad_id
       JOIN managers m ON m.id = s.manager_id
      WHERE sp.player_id = $1 AND m.id <> $2
        AND (s.is_private = false OR EXISTS (
              SELECT 1 FROM transfer_listings t
               WHERE t.player_id = sp.player_id AND t.seller_manager_id = m.id AND t.status = 'open'))
      ORDER BY m.id`,
    [playerId, viewerId],
  );
  return rows;
}

async function inSquadOf(db: Queryable, managerId: number, playerId: number): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM squad_players sp JOIN squads s ON s.id = sp.squad_id
      WHERE s.manager_id = $1 AND sp.player_id = $2`,
    [managerId, playerId],
  );
  return (rowCount ?? 0) > 0;
}

/** The offer if the caller is one of its two parties; 404 otherwise, so ids don't leak. */
async function offerForParty(db: Queryable, id: number, userId: number) {
  const { rows } = await db.query<{ id: number; player_id: number; from_manager_id: number; to_manager_id: number }>(
    `SELECT id, player_id, from_manager_id, to_manager_id FROM transfer_offers
      WHERE id = $1 AND (from_manager_id = $2 OR to_manager_id = $2)`,
    [id, userId],
  );
  if (!rows[0]) throw notFound('Offer not found');
  return rows[0];
}

const RETRYABLE_PG_CODES = new Set(['40P01', '40001']); // deadlock_detected, serialization_failure
const MAX_TX_ATTEMPTS = 3;

/** Runs `fn` in a transaction; retried when PostgreSQL aborts it to break a deadlock. */
async function inTransaction<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      const code = (err as { code?: unknown }).code;
      if (!(err instanceof HttpError) && typeof code === 'string' && RETRYABLE_PG_CODES.has(code) && attempt < MAX_TX_ATTEMPTS) {
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
}

function parseAmount(v: unknown): number {
  // VULN(negative-bid): only the type and the maximum are checked. The minimum of €1
  // exists in the web form alone (CWE-20 / A06:2025), so an offer can be negative.
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v > MAX_OFFER_AMOUNT) {
    throw badRequest(`"amount" must be a whole number of euros, at most ${MAX_OFFER_AMOUNT}`, 'VALIDATION_ERROR');
  }
  return v;
}

const insufficientBudget = () =>
  new HttpError(400, 'INSUFFICIENT_BUDGET', 'The buyer’s budget does not cover this offer');

/** Records a solve; a failure is logged and never surfaced (the transfer is already committed). */
async function recordSolve(db: Queryable, id: string, context: Record<string, unknown>): Promise<void> {
  try {
    await solve(id, context, db);
  } catch (err) {
    console.error(`[offers] could not record ${id} solve:`, (err as Error).message);
  }
}

export function offersRouter(ctx: AppContext): Router {
  const router = Router();

  // Accept an offer you received: the player and the money change hands in one transaction.
  // VULN(csrf-accept-offer): this route also takes the session cookie, which the browser
  // attaches by itself, and asks for no CSRF token and checks no Origin (CWE-352 / A01:2025).
  // It needs no body either, so a plain HTML form on another origin can submit it.
  router.post('/:id/accept', requireAuthOrSessionCookie, async (req, res) => {
    const user = currentUser(req);
    const offer = await offerForParty(ctx.db, idParam(req), user.id);
    if (offer.to_manager_id !== user.id) throw forbidden('Only the player’s owner can accept this offer');
    const sellerId = offer.to_manager_id;
    const buyerId = offer.from_manager_id;
    const playerId = offer.player_id;

    // `moot` = the offer can never succeed any more; it is expired and committed, then reported.
    // Buyer-side causes are reported to the seller as one generic error (see the top of the file).
    const unavailable = async (client: pg.PoolClient, reason: DeclineReason) => {
      await client.query(
        `UPDATE transfer_offers SET status = 'expired', decided_at = now(), decline_reason = $2 WHERE id = $1`,
        [offer.id, reason],
      );
      return { moot: conflict('This offer can no longer be completed. It has expired.', 'OFFER_UNAVAILABLE') };
    };
    const outcome = await inTransaction(ctx.db, async (client) => {
      // VULN(race-bid-budget): the budget is read here, before (and outside) the row locks
      // below, and never re-read under them (CWE-367 / A06:2025). Accepts by different
      // sellers can all see the same balance and each spend it.
      const { rows: balance } = await client.query<{ budget: number }>('SELECT budget FROM managers WHERE id = $1', [
        buyerId,
      ]);
      if (!balance[0]) throw notFound('Offer not found');
      const buyerBudget = balance[0].budget;

      await client.query(
        `SELECT id FROM transfer_listings
          WHERE player_id = $1 AND seller_manager_id = $2 AND status = 'open'
          ORDER BY id FOR UPDATE`,
        [playerId, sellerId],
      );
      const { rows: managers } = await client.query<{ id: number }>(
        'SELECT id FROM managers WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
        [[sellerId, buyerId]],
      );
      if (managers.length !== 2) throw notFound('Offer not found');

      const { rows: locked } = await client.query<{ status: OfferStatus; amount: number }>(
        'SELECT status, amount FROM transfer_offers WHERE id = $1 FOR UPDATE',
        [offer.id],
      );
      if (!locked[0]) throw notFound('Offer not found');
      if (locked[0].status !== 'pending') throw conflict('This offer is no longer pending', 'OFFER_NOT_PENDING');
      const amount = locked[0].amount;

      if (!(await inSquadOf(client, sellerId, playerId))) {
        // Every pending offer to this seller for the player is stale now.
        await client.query(
          `UPDATE transfer_offers SET status = 'expired', decided_at = now()
            WHERE player_id = $1 AND to_manager_id = $2 AND status = 'pending'`,
          [playerId, sellerId],
        );
        return { moot: conflict('The player is no longer in your squad', 'PLAYER_MOVED') };
      }

      if (buyerBudget < amount) return unavailable(client, 'INSUFFICIENT_BUDGET');

      let { rows: squads } = await client.query<{ id: number }>(
        'SELECT id FROM squads WHERE manager_id = $1 FOR UPDATE',
        [buyerId],
      );
      if (!squads[0]) {
        const { rows: bm } = await client.query<{ username: string }>('SELECT username FROM managers WHERE id = $1', [
          buyerId,
        ]);
        ({ rows: squads } = await client.query<{ id: number }>(
          'INSERT INTO squads (manager_id, name) VALUES ($1, $2) RETURNING id',
          [buyerId, `${bm[0]!.username} XI`],
        ));
      }
      const buyerSquadId = squads[0]!.id;
      const { rows: members } = await client.query<{ player_id: number }>(
        'SELECT player_id FROM squad_players WHERE squad_id = $1',
        [buyerSquadId],
      );
      if (members.some((m) => m.player_id === playerId)) return unavailable(client, 'BUYER_HAS_PLAYER');
      if (members.length >= MAX_SQUAD_SIZE) return unavailable(client, 'BUYER_SQUAD_FULL');

      const removed = await client.query(
        `DELETE FROM squad_players sp USING squads s
          WHERE sp.squad_id = s.id AND s.manager_id = $1 AND sp.player_id = $2`,
        [sellerId, playerId],
      );
      if (!removed.rowCount) throw conflict('The player is no longer in your squad', 'PLAYER_MOVED');
      await client.query('INSERT INTO squad_players (squad_id, player_id) VALUES ($1, $2)', [buyerSquadId, playerId]);

      const debited = await client.query<{ budget: number }>(
        'UPDATE managers SET budget = budget - $1 WHERE id = $2 RETURNING budget',
        [amount, buyerId],
      );
      const credited = await client.query<{ budget: number }>(
        'UPDATE managers SET budget = budget + $1 WHERE id = $2 RETURNING budget',
        [amount, sellerId],
      );

      await client.query(`UPDATE transfer_offers SET status = 'accepted', decided_at = now() WHERE id = $1`, [offer.id]);
      await client.query(
        `UPDATE transfer_offers SET status = 'expired', decided_at = now()
          WHERE player_id = $1 AND to_manager_id = $2 AND status = 'pending' AND id <> $3`,
        [playerId, sellerId, offer.id],
      );
      await client.query(
        `UPDATE transfer_listings SET status = 'withdrawn'
          WHERE player_id = $1 AND seller_manager_id = $2 AND status = 'open'`,
        [playerId, sellerId],
      );
      return { budget: credited.rows[0]!.budget, buyerBudget: debited.rows[0]!.budget, amount };
    });

    if ('moot' in outcome) throw outcome.moot;

    // Challenge detection, after the commit: from what the deal did, not from the request alone.
    const deal = { offer_id: offer.id, amount: outcome.amount, seller_id: sellerId, buyer_id: buyerId };
    if (outcome.amount < 0) await recordSolve(ctx.db, 'negative-bid', deal);
    if (outcome.amount > 0 && outcome.buyerBudget < 0) {
      await recordSolve(ctx.db, 'race-bid-budget', { ...deal, buyer_budget: outcome.buyerBudget });
    }
    if (authenticatedByCookie(req) && isForeignOrigin(req, ctx.config)) {
      await recordSolve(ctx.db, 'csrf-accept-offer', { ...deal, origin: req.get('origin') });
    }
    res.json({ offer: await findOffer(ctx.db, offer.id, user.id), budget: outcome.budget });
  });

  // Everything below needs the bearer token.
  router.use(requireAuth);

  // List your own offers: box=in (received) or out (sent), optionally by status.
  router.get('/', async (req, res) => {
    const user = currentUser(req);
    const box = queryString(req, 'box') ?? 'in';
    if (!(BOXES as readonly string[]).includes(box)) throw badRequest('"box" must be in or out', 'INVALID_PARAM');
    const status = queryString(req, 'status') ?? 'all';
    if (status !== 'all' && !(OFFER_STATUSES as readonly string[]).includes(status)) {
      throw badRequest(`"status" must be one of ${OFFER_STATUSES.join(', ')} or all`, 'INVALID_PARAM');
    }
    const { page, pageSize, offset } = pagination(req);
    const column = box === 'in' ? 'o.to_manager_id' : 'o.from_manager_id';
    const where = `WHERE ${column} = $1 AND ($2::text = 'all' OR o.status = $2)`;
    const total = await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM transfer_offers o ${where}`, [
      user.id,
      status,
    ]);
    const { rows } = await ctx.db.query<OfferRow>(
      `${OFFER_SELECT} ${where} ORDER BY o.created_at DESC, o.id DESC LIMIT $3 OFFSET $4`,
      [user.id, status, pageSize, offset],
    );
    res.json({ items: rows.map((r) => offerJson(r, user.id)), total: total.rows[0]!.n, page, page_size: pageSize });
  });

  // Pending counts for the nav badge.
  router.get('/summary', async (req, res) => {
    const user = currentUser(req);
    const { rows } = await ctx.db.query<{ pending_in: number; pending_out: number }>(
      `SELECT count(*) FILTER (WHERE to_manager_id = $1)::int AS pending_in,
              count(*) FILTER (WHERE from_manager_id = $1)::int AS pending_out
         FROM transfer_offers
        WHERE status = 'pending' AND (to_manager_id = $1 OR from_manager_id = $1)`,
      [user.id],
    );
    res.json(rows[0]);
  });

  // Can I make an offer for this player, and to whom? Used by the player page.
  router.get('/players/:id', async (req, res) => {
    const user = currentUser(req);
    const playerId = idParam(req);
    const player = await ctx.db.query('SELECT 1 FROM players WHERE id = $1', [playerId]);
    if (!player.rowCount) throw notFound('Player not found');
    const inMySquad = await inSquadOf(ctx.db, user.id, playerId);
    const owners = inMySquad ? [] : await offerableOwners(ctx.db, playerId, user.id);
    const pending = await ctx.db.query<OfferRow>(
      `${OFFER_SELECT} WHERE o.player_id = $1 AND o.from_manager_id = $2 AND o.status = 'pending'`,
      [playerId, user.id],
    );
    res.json({
      player_id: playerId,
      in_my_squad: inMySquad,
      owners: owners.map((m) => managerRef(m.id, m.username, m.display_name)),
      pending_offer: pending.rows[0] ? offerJson(pending.rows[0], user.id) : null,
    });
  });

  router.get('/:id', async (req, res) => {
    const user = currentUser(req);
    const offer = await offerForParty(ctx.db, idParam(req), user.id);
    res.json(await findOffer(ctx.db, offer.id, user.id));
  });

  // Make an offer for a player in another manager's squad.
  router.post('/', async (req, res) => {
    const user = currentUser(req);
    const b = body(req);
    const playerId = toPositiveInt(b.player_id);
    if (playerId === undefined) throw badRequest('"player_id" is required', 'VALIDATION_ERROR');
    const amount = parseAmount(b.amount);
    let toManagerId: number | undefined;
    if (b.to_manager_id !== undefined && b.to_manager_id !== null) {
      toManagerId = toPositiveInt(b.to_manager_id);
      if (toManagerId === undefined) throw badRequest('"to_manager_id" must be a manager id', 'VALIDATION_ERROR');
    }
    const message = stringField(b, 'message', { max: OFFER_MESSAGE_MAX }) || null;
    if (message !== null && CONTROL_CHARS.test(message)) {
      throw badRequest('"message" must not contain control characters', 'VALIDATION_ERROR');
    }

    const player = await ctx.db.query('SELECT 1 FROM players WHERE id = $1', [playerId]);
    if (!player.rowCount) throw notFound('Player not found');

    const id = await inTransaction(ctx.db, async (client) => {
      // The bidder's row lock serialises their offers: the pending cap and budget check hold.
      const { rows: me } = await client.query<{ budget: number }>(
        'SELECT budget FROM managers WHERE id = $1 FOR UPDATE',
        [user.id],
      );
      if (!me[0]) throw notFound('Manager not found');

      if (await inSquadOf(client, user.id, playerId)) {
        throw badRequest('That player is already in your squad', 'OWN_PLAYER');
      }
      const squadSize = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM squad_players sp JOIN squads s ON s.id = sp.squad_id WHERE s.manager_id = $1`,
        [user.id],
      );
      if (squadSize.rows[0]!.n >= MAX_SQUAD_SIZE) {
        throw conflict(`Your squad is full (${MAX_SQUAD_SIZE} players). Release or sell someone first.`, 'SQUAD_FULL');
      }
      const owners = await offerableOwners(client, playerId, user.id);
      if (owners.length === 0) {
        throw badRequest(
          'No other manager can take offers for this player. Unowned players are sold by their club on the transfer market.',
          'PLAYER_NOT_OWNED',
        );
      }
      let target: number;
      if (toManagerId !== undefined) {
        if (!owners.some((o) => o.id === toManagerId)) {
          throw badRequest('That manager cannot take offers for this player', 'NOT_PLAYER_OWNER');
        }
        target = toManagerId;
      } else if (owners.length === 1) {
        target = owners[0]!.id;
      } else {
        throw badRequest('Several managers have this player: choose one with "to_manager_id"', 'OWNER_REQUIRED');
      }

      if (amount > me[0].budget) throw insufficientBudget();

      const counts = await client.query<{ n: number; same: number }>(
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE player_id = $2)::int AS same
           FROM transfer_offers WHERE from_manager_id = $1 AND status = 'pending'`,
        [user.id, playerId],
      );
      if (counts.rows[0]!.same > 0) {
        throw conflict('You already have a pending offer for this player', 'OFFER_ALREADY_PENDING');
      }
      if (counts.rows[0]!.n >= MAX_PENDING_OFFERS) {
        throw conflict(
          `You can have at most ${MAX_PENDING_OFFERS} pending offers. Withdraw one first.`,
          'OFFER_LIMIT_REACHED',
        );
      }

      try {
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO transfer_offers (player_id, from_manager_id, to_manager_id, amount, message)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [playerId, user.id, target, amount, message],
        );
        return rows[0]!.id;
      } catch (err) {
        if ((err as { code?: string }).code === '23505') {
          throw conflict('You already have a pending offer for this player', 'OFFER_ALREADY_PENDING');
        }
        throw err;
      }
    });
    res.status(201).json(await findOffer(ctx.db, id, user.id));
  });

  /** Moves a pending offer to `status` if the caller is the given party. */
  async function decide(
    req: Request,
    party: 'to' | 'from',
    status: 'rejected' | 'withdrawn',
  ) {
    const user = currentUser(req);
    const offer = await offerForParty(ctx.db, idParam(req), user.id);
    const allowed = party === 'to' ? offer.to_manager_id === user.id : offer.from_manager_id === user.id;
    if (!allowed) {
      throw forbidden(party === 'to' ? 'Only the player’s owner can reject this offer' : 'Only the bidder can withdraw this offer');
    }
    const updated = await ctx.db.query(
      `UPDATE transfer_offers SET status = $1, decided_at = now() WHERE id = $2 AND status = 'pending'`,
      [status, offer.id],
    );
    if (!updated.rowCount) throw conflict('This offer is no longer pending', 'OFFER_NOT_PENDING');
    return findOffer(ctx.db, offer.id, user.id);
  }

  router.post('/:id/reject', async (req, res) => {
    res.json(await decide(req, 'to', 'rejected'));
  });

  router.post('/:id/withdraw', async (req, res) => {
    res.json(await decide(req, 'from', 'withdrawn'));
  });

  return router;
}
