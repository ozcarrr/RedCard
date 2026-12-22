// /api/transfers: transfer market (list, sell, buy, withdraw).
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { HttpError, badRequest, conflict, forbidden, notFound } from '../http/errors.ts';
import { body, idParam, queryString, toPositiveInt } from '../http/params.ts';
import type { Queryable } from '../db/pool.ts';
import { managerRef } from './shapes.ts';
import { MAX_SQUAD_SIZE } from './squads.ts';

export const MAX_ASKING_PRICE = 10_000_000_000;
const STATUSES = ['open', 'sold', 'withdrawn', 'all'] as const;

const LISTING_SELECT = `SELECT t.id, t.asking_price, t.status, t.created_at, t.sold_at,
       p.id AS player_id, p.display_name AS player_display_name, p.position, p.overall, p.market_value,
       c.id AS club_id, c.slug AS club_slug, c.name AS club_name, c.short_name AS club_short_name,
       s.id AS seller_id, s.username AS seller_username, s.display_name AS seller_display_name,
       b.id AS buyer_id, b.username AS buyer_username, b.display_name AS buyer_display_name
  FROM transfer_listings t
  JOIN players p ON p.id = t.player_id
  JOIN clubs c ON c.id = p.club_id
  LEFT JOIN managers s ON s.id = t.seller_manager_id
  LEFT JOIN managers b ON b.id = t.buyer_manager_id`;

interface ListingRow {
  id: number;
  asking_price: number;
  status: 'open' | 'sold' | 'withdrawn';
  created_at: Date;
  sold_at: Date | null;
  player_id: number;
  player_display_name: string;
  position: string;
  overall: number;
  market_value: number;
  club_id: number;
  club_slug: string;
  club_name: string;
  club_short_name: string;
  seller_id: number | null;
  seller_username: string | null;
  seller_display_name: string | null;
  buyer_id: number | null;
  buyer_username: string | null;
  buyer_display_name: string | null;
}

function listingJson(r: ListingRow) {
  return {
    id: r.id,
    player: {
      id: r.player_id,
      display_name: r.player_display_name,
      position: r.position,
      overall: r.overall,
      market_value: r.market_value,
      club: { id: r.club_id, slug: r.club_slug, name: r.club_name, short_name: r.club_short_name },
    },
    /** null = the club itself is selling. */
    seller: managerRef(r.seller_id, r.seller_username, r.seller_display_name),
    asking_price: r.asking_price,
    status: r.status,
    created_at: r.created_at,
    buyer: managerRef(r.buyer_id, r.buyer_username, r.buyer_display_name),
    sold_at: r.sold_at,
  };
}

async function findListing(db: Queryable, id: number) {
  const { rows } = await db.query<ListingRow>(`${LISTING_SELECT} WHERE t.id = $1`, [id]);
  return rows[0] ? listingJson(rows[0]) : undefined;
}

export function transfersRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const status = queryString(req, 'status') ?? 'open';
    if (!(STATUSES as readonly string[]).includes(status)) {
      throw badRequest('"status" must be open, sold, withdrawn or all', 'INVALID_PARAM');
    }
    const { rows } = await ctx.db.query<ListingRow>(
      `${LISTING_SELECT}
        WHERE ($1::text = 'all' OR t.status = $1)
        ORDER BY t.created_at DESC, t.id DESC`,
      [status],
    );
    res.json({ items: rows.map(listingJson), total: rows.length });
  });

  // List a player from your own squad.
  router.post('/', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const b = body(req);
    const playerId = toPositiveInt(b.player_id);
    if (playerId === undefined) throw badRequest('"player_id" is required', 'VALIDATION_ERROR');
    const price = b.asking_price;
    if (typeof price !== 'number' || !Number.isSafeInteger(price) || price <= 0 || price > MAX_ASKING_PRICE) {
      throw badRequest(`"asking_price" must be a whole number of euros between 1 and ${MAX_ASKING_PRICE}`, 'VALIDATION_ERROR');
    }

    const owned = await ctx.db.query(
      `SELECT 1 FROM squad_players sp JOIN squads s ON s.id = sp.squad_id
        WHERE s.manager_id = $1 AND sp.player_id = $2`,
      [user.id, playerId],
    );
    if (!owned.rowCount) throw badRequest('You can only sell players from your own squad', 'PLAYER_NOT_IN_SQUAD');
    const existing = await ctx.db.query(
      `SELECT 1 FROM transfer_listings WHERE seller_manager_id = $1 AND player_id = $2 AND status = 'open'`,
      [user.id, playerId],
    );
    if (existing.rowCount) throw conflict('That player is already on the market', 'ALREADY_LISTED');

    const { rows } = await ctx.db.query<{ id: number }>(
      `INSERT INTO transfer_listings (player_id, seller_manager_id, asking_price) VALUES ($1, $2, $3) RETURNING id`,
      [playerId, user.id, price],
    );
    res.status(201).json(await findListing(ctx.db, rows[0]!.id));
  });

  // Buy a listed player. One transaction; the listing and both managers are row-locked
  // (SELECT … FOR UPDATE) so concurrent purchases cannot double-spend or double-sell.
  router.post('/:id/buy', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);
    const client = await ctx.db.connect();
    let budget: number;
    try {
      await client.query('BEGIN');
      const { rows: listings } = await client.query<{
        id: number;
        player_id: number;
        seller_manager_id: number | null;
        asking_price: number;
        status: string;
      }>(
        'SELECT id, player_id, seller_manager_id, asking_price, status FROM transfer_listings WHERE id = $1 FOR UPDATE',
        [id],
      );
      const listing = listings[0];
      if (!listing) throw notFound('Listing not found');
      if (listing.status !== 'open') throw conflict('This listing is no longer open', 'LISTING_NOT_OPEN');
      if (listing.seller_manager_id === user.id) throw badRequest('You cannot buy your own listing', 'CANNOT_BUY_OWN');

      // Lock buyer (and seller) in id order to avoid deadlocks.
      const managerIds = listing.seller_manager_id === null ? [user.id] : [user.id, listing.seller_manager_id];
      const { rows: managers } = await client.query<{ id: number; budget: number }>(
        'SELECT id, budget FROM managers WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE',
        [managerIds],
      );
      const buyer = managers.find((m) => m.id === user.id);
      if (!buyer) throw notFound('Manager not found');
      if (buyer.budget < listing.asking_price) {
        throw new HttpError(400, 'INSUFFICIENT_FUNDS', 'Your budget is too small for this transfer');
      }

      let { rows: squads } = await client.query<{ id: number }>(
        'SELECT id FROM squads WHERE manager_id = $1 FOR UPDATE',
        [user.id],
      );
      if (!squads[0]) {
        ({ rows: squads } = await client.query<{ id: number }>(
          `INSERT INTO squads (manager_id, name) VALUES ($1, $2) RETURNING id`,
          [user.id, `${user.username} XI`],
        ));
      }
      const buyerSquadId = squads[0]!.id;
      const { rows: members } = await client.query<{ player_id: number }>(
        'SELECT player_id FROM squad_players WHERE squad_id = $1',
        [buyerSquadId],
      );
      if (members.some((m) => m.player_id === listing.player_id)) {
        throw conflict('That player is already in your squad', 'ALREADY_IN_SQUAD');
      }
      if (members.length >= MAX_SQUAD_SIZE) {
        throw conflict(`Your squad is full (${MAX_SQUAD_SIZE} players). Release or sell someone first.`, 'SQUAD_FULL');
      }

      if (listing.seller_manager_id !== null) {
        const removed = await client.query(
          `DELETE FROM squad_players sp USING squads s
            WHERE sp.squad_id = s.id AND s.manager_id = $1 AND sp.player_id = $2`,
          [listing.seller_manager_id, listing.player_id],
        );
        if (!removed.rowCount) throw conflict('The seller no longer has this player', 'LISTING_NOT_OPEN');
        // Pending offers to the seller for this player can never be accepted now.
        await client.query(
          `UPDATE transfer_offers SET status = 'expired', decided_at = now()
            WHERE player_id = $1 AND to_manager_id = $2 AND status = 'pending'`,
          [listing.player_id, listing.seller_manager_id],
        );
        await client.query('UPDATE managers SET budget = budget + $1 WHERE id = $2', [
          listing.asking_price,
          listing.seller_manager_id,
        ]);
      }

      const updated = await client.query<{ budget: number }>(
        'UPDATE managers SET budget = budget - $1 WHERE id = $2 RETURNING budget',
        [listing.asking_price, user.id],
      );
      budget = updated.rows[0]!.budget;
      await client.query('INSERT INTO squad_players (squad_id, player_id) VALUES ($1, $2)', [
        buyerSquadId,
        listing.player_id,
      ]);
      await client.query(
        `UPDATE transfer_listings SET status = 'sold', buyer_manager_id = $1, sold_at = now() WHERE id = $2`,
        [user.id, id],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    res.json({ listing: await findListing(ctx.db, id), budget });
  });

  // Withdraw your own open listing.
  router.delete('/:id', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);
    const { rows } = await ctx.db.query<{ seller_manager_id: number | null; status: string }>(
      'SELECT seller_manager_id, status FROM transfer_listings WHERE id = $1',
      [id],
    );
    const listing = rows[0];
    if (!listing) throw notFound('Listing not found');
    if (listing.seller_manager_id !== user.id) throw forbidden('You can only withdraw your own listings');
    if (listing.status !== 'open') throw conflict('This listing is no longer open', 'LISTING_NOT_OPEN');
    await ctx.db.query(`UPDATE transfer_listings SET status = 'withdrawn' WHERE id = $1 AND status = 'open'`, [id]);
    res.json(await findListing(ctx.db, id));
  });

  return router;
}
