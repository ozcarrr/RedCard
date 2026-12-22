// GET /api/squads, GET /api/squads/public, GET /api/squads/:id, PUT /api/squads/:id
//
// Squad membership is managed through the transfer market: PUT can rename the
// squad, change formation/privacy and release players (player_ids must be a
// subset of the current squad), but new players are only added by buying them
// (POST /api/transfers/:id/buy).
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { badRequest, forbidden, notFound } from '../http/errors.ts';
import { body, idParam, stringField, toPositiveInt } from '../http/params.ts';
import type { Queryable } from '../db/pool.ts';
import { PLAYER_SUMMARY_COLUMNS, managerRef, playerSummary, type PlayerSummaryRow } from './shapes.ts';

export const MAX_SQUAD_SIZE = 15;
const FORMATION_RE = /^[1-9](-[1-9]){2,4}$/;

interface SquadRow {
  id: number;
  manager_id: number;
  name: string;
  formation: string;
  is_private: boolean;
  username: string;
  display_name: string;
}

async function findSquad(db: Queryable, where: string, value: number): Promise<SquadRow | undefined> {
  const { rows } = await db.query<SquadRow>(
    `SELECT s.id, s.manager_id, s.name, s.formation, s.is_private, m.username, m.display_name
       FROM squads s JOIN managers m ON m.id = s.manager_id
      WHERE ${where} = $1`,
    [value],
  );
  return rows[0];
}

async function squadDetail(db: Queryable, squad: SquadRow) {
  const { rows } = await db.query<PlayerSummaryRow>(
    `SELECT ${PLAYER_SUMMARY_COLUMNS}
       FROM squad_players sp
       JOIN players p ON p.id = sp.player_id
       JOIN clubs c ON c.id = p.club_id
      WHERE sp.squad_id = $1
      ORDER BY CASE p.position WHEN 'GK' THEN 1 WHEN 'DF' THEN 2 WHEN 'MF' THEN 3 ELSE 4 END, p.overall DESC, p.id`,
    [squad.id],
  );
  return {
    id: squad.id,
    name: squad.name,
    formation: squad.formation,
    is_private: squad.is_private,
    manager: managerRef(squad.manager_id, squad.username, squad.display_name),
    players: rows.map(playerSummary),
    player_count: rows.length,
    total_value: rows.reduce((sum, r) => sum + r.market_value, 0),
  };
}

export function squadsRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/public', async (_req, res) => {
    const { rows } = await ctx.db.query(
      `SELECT s.id, s.name, s.formation, s.manager_id, m.username, m.display_name,
              count(sp.player_id)::int AS player_count,
              COALESCE(sum(p.market_value), 0)::bigint AS total_value
         FROM squads s
         JOIN managers m ON m.id = s.manager_id
         LEFT JOIN squad_players sp ON sp.squad_id = s.id
         LEFT JOIN players p ON p.id = sp.player_id
        WHERE s.is_private = false
        GROUP BY s.id, m.id
        ORDER BY total_value DESC, s.id`,
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        formation: r.formation,
        is_private: false,
        manager: managerRef(r.manager_id, r.username, r.display_name),
        player_count: r.player_count,
        total_value: r.total_value,
      })),
      total: rows.length,
    });
  });

  router.get('/', requireAuth, async (req, res) => {
    const squad = await findSquad(ctx.db, 's.manager_id', currentUser(req).id);
    if (!squad) throw notFound('You do not have a squad yet');
    res.json(await squadDetail(ctx.db, squad));
  });

  router.get('/:id', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const squad = await findSquad(ctx.db, 's.id', idParam(req));
    if (!squad || (squad.is_private && squad.manager_id !== user.id)) throw notFound('Squad not found');
    res.json(await squadDetail(ctx.db, squad));
  });

  router.put('/:id', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);
    const b = body(req);

    const name = stringField(b, 'name', { max: 64 });
    if (name !== undefined && name === '') throw badRequest('"name" cannot be empty', 'VALIDATION_ERROR');
    const formation = stringField(b, 'formation', { max: 16 });
    if (formation !== undefined) {
      const outfield = formation.split('-').reduce((sum, n) => sum + Number(n), 0);
      if (!FORMATION_RE.test(formation) || outfield !== 10) {
        throw badRequest('"formation" must look like 4-4-2 (outfield players adding up to 10)', 'VALIDATION_ERROR');
      }
    }
    if (b.is_private !== undefined && typeof b.is_private !== 'boolean') {
      throw badRequest('"is_private" must be a boolean', 'VALIDATION_ERROR');
    }
    let playerIds: number[] | undefined;
    if (b.player_ids !== undefined) {
      if (!Array.isArray(b.player_ids)) throw badRequest('"player_ids" must be an array', 'VALIDATION_ERROR');
      const ids = b.player_ids.map((v) => toPositiveInt(v));
      if (ids.some((v) => v === undefined)) throw badRequest('"player_ids" must contain player ids', 'VALIDATION_ERROR');
      playerIds = [...new Set(ids as number[])];
      if (playerIds.length > MAX_SQUAD_SIZE) {
        throw badRequest(`A squad has at most ${MAX_SQUAD_SIZE} players`, 'SQUAD_TOO_LARGE');
      }
    }

    const client = await ctx.db.connect();
    try {
      await client.query('BEGIN');
      const squad = await findSquad(client, 's.id', id);
      if (!squad || (squad.is_private && squad.manager_id !== user.id)) throw notFound('Squad not found');
      if (squad.manager_id !== user.id) throw forbidden('You can only edit your own squad');
      await client.query('SELECT id FROM squads WHERE id = $1 FOR UPDATE', [id]);

      if (playerIds !== undefined) {
        const current = await client.query<{ player_id: number }>(
          'SELECT player_id FROM squad_players WHERE squad_id = $1',
          [id],
        );
        const currentIds = new Set(current.rows.map((r) => r.player_id));
        const added = playerIds.filter((pid) => !currentIds.has(pid));
        if (added.length > 0) {
          throw badRequest(
            `Players ${added.join(', ')} are not in your squad. Sign new players on the transfer market.`,
            'PLAYER_NOT_IN_SQUAD',
          );
        }
        const released = [...currentIds].filter((pid) => !playerIds.includes(pid));
        if (released.length > 0) {
          await client.query('DELETE FROM squad_players WHERE squad_id = $1 AND player_id = ANY($2::int[])', [
            id,
            released,
          ]);
          // A released player can no longer be sold by this manager.
          await client.query(
            `UPDATE transfer_listings SET status = 'withdrawn'
              WHERE status = 'open' AND seller_manager_id = $1 AND player_id = ANY($2::int[])`,
            [user.id, released],
          );
          // Nor can offers made to this manager for them be accepted.
          await client.query(
            `UPDATE transfer_offers SET status = 'expired', decided_at = now()
              WHERE status = 'pending' AND to_manager_id = $1 AND player_id = ANY($2::int[])`,
            [user.id, released],
          );
        }
      }

      await client.query(
        `UPDATE squads SET name = COALESCE($1, name), formation = COALESCE($2, formation),
                           is_private = COALESCE($3, is_private)
          WHERE id = $4`,
        [name ?? null, formation ?? null, typeof b.is_private === 'boolean' ? b.is_private : null, id],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    const squad = await findSquad(ctx.db, 's.id', id);
    res.json(await squadDetail(ctx.db, squad!));
  });

  return router;
}
