// Helpers shared by the exploit tests of the transfer-offer challenges.
import type { Express } from 'express';
import request from 'supertest';
import { expect } from 'vitest';
import { bearer, db, registerManager } from './helpers.ts';

export type Mgr = Awaited<ReturnType<typeof registerManager>>;
export const START_BUDGET = 100_000_000;

export async function budgetOf(m: Mgr): Promise<number> {
  const { rows } = await db().query<{ budget: number }>('SELECT budget FROM managers WHERE id = $1', [m.manager.id]);
  return rows[0]!.budget;
}

export async function squadOf(m: Mgr): Promise<number[]> {
  const { rows } = await db().query<{ player_id: number }>(
    'SELECT sp.player_id FROM squad_players sp JOIN squads s ON s.id = sp.squad_id WHERE s.manager_id = $1 ORDER BY 1',
    [m.manager.id],
  );
  return rows.map((r) => r.player_id);
}

/** Puts a player nobody owns or sells into the manager's squad and returns the player id. */
export async function givePlayer(m: Mgr): Promise<number> {
  const { rows } = await db().query<{ player_id: number }>(
    `INSERT INTO squad_players (squad_id, player_id)
     SELECT s.id, p.id FROM squads s, players p
      WHERE s.manager_id = $1
        AND NOT EXISTS (SELECT 1 FROM squad_players sp WHERE sp.player_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM transfer_listings t WHERE t.player_id = p.id)
      ORDER BY p.id DESC LIMIT 1
     RETURNING player_id`,
    [m.manager.id],
  );
  return rows[0]!.player_id;
}

/** Makes an offer through the API and returns its id. */
export async function makeOffer(app: Express, buyer: Mgr, playerId: number, amount: number): Promise<number> {
  const res = await request(app).post('/api/offers').set(bearer(buyer.token)).send({ player_id: playerId, amount });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as number;
}

export function acceptOffer(app: Express, seller: Mgr, offerId: number) {
  return request(app).post(`/api/offers/${offerId}/accept`).set(bearer(seller.token));
}
