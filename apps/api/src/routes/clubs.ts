// GET /api/clubs, GET /api/clubs/:id, GET /api/clubs/:id/badge
import path from 'node:path';
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { notFound } from '../http/errors.ts';
import { idParam, queryString } from '../http/params.ts';
import { SEED_DIR, SEED_BADGES_DIR } from '../paths.ts';
import { badgeUrl } from './shapes.ts';

interface ClubRow {
  id: number;
  slug: string;
  name: string;
  short_name: string;
  league_id: number;
  league_slug: string;
  league_name: string;
  city: string | null;
  stadium: string | null;
  founded: number | null;
  color_primary: string;
  color_secondary: string;
}

const CLUB_COLUMNS = `c.id, c.slug, c.name, c.short_name, c.league_id, l.slug AS league_slug, l.name AS league_name,
  c.city, c.stadium, c.founded, c.color_primary, c.color_secondary`;

function club(row: ClubRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    short_name: row.short_name,
    league: { id: row.league_id, slug: row.league_slug, name: row.league_name },
    city: row.city,
    stadium: row.stadium,
    founded: row.founded,
    colors: { primary: row.color_primary, secondary: row.color_secondary },
    badge: badgeUrl(row.id),
  };
}

export function clubsRouter(ctx: AppContext): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const league = queryString(req, 'league');
    const { rows } = await ctx.db.query<ClubRow>(
      `SELECT ${CLUB_COLUMNS} FROM clubs c JOIN leagues l ON l.id = c.league_id
        WHERE ($1::text IS NULL OR l.slug = $1)
        ORDER BY l.id, c.name`,
      [league ?? null],
    );
    res.json({ items: rows.map(club), total: rows.length });
  });

  router.get('/:id', async (req, res) => {
    const id = idParam(req);
    const { rows } = await ctx.db.query<ClubRow>(
      `SELECT ${CLUB_COLUMNS} FROM clubs c JOIN leagues l ON l.id = c.league_id WHERE c.id = $1`,
      [id],
    );
    if (!rows[0]) throw notFound('Club not found');
    const players = await ctx.db.query(
      `SELECT id, display_name, position, nationality, shirt_number, overall, market_value
         FROM players WHERE club_id = $1
        ORDER BY shirt_number NULLS LAST, id`,
      [id],
    );
    res.json({ ...club(rows[0]), players: players.rows });
  });

  router.get('/:id/badge', async (req, res) => {
    const id = idParam(req);
    const { rows } = await ctx.db.query<{ badge_path: string | null }>('SELECT badge_path FROM clubs WHERE id = $1', [
      id,
    ]);
    const badgePath = rows[0]?.badge_path;
    if (!badgePath) throw notFound('Badge not found');
    // The path comes from the seed (badges/<slug>.svg), never from the request.
    // Still, only ever serve files that resolve inside the seed badges directory.
    const file = path.resolve(SEED_DIR, badgePath);
    if (path.dirname(file) !== SEED_BADGES_DIR || path.extname(file) !== '.svg') throw notFound('Badge not found');
    res.type('image/svg+xml');
    res.set('Cache-Control', 'public, max-age=3600');
    res.sendFile(file, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Badge not found' } });
    });
  });

  return router;
}
