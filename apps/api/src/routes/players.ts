// GET /api/players, GET /api/players/:id, PUT /api/players/:id/bio
import { Router } from 'express';
import type pg from 'pg';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { badRequest, notFound } from '../http/errors.ts';
import { body, idParam, isPlainObject, pagination, queryInt, queryString } from '../http/params.ts';
import { solve } from '../challenges/engine.ts';
import { detectManagerLeak } from '../challenges/detectors/manager-leak.ts';
import { sanitizeBio } from '../lib/sanitize-bio.ts';
import { detectStoredXss } from '../lib/xss-detect.ts';
import { PLAYER_SUMMARY_COLUMNS, badgeUrl, managerRef, playerSummary, type PlayerSummaryRow } from './shapes.ts';

export const BIO_MAX_LENGTH = 2000;
export const POSITIONS = ['GK', 'DF', 'MF', 'FW'] as const;

const SORT_COLUMNS: Record<string, string> = {
  overall: 'p.overall',
  market_value: 'p.market_value',
  name: 'p.display_name',
};

const RATING_COLUMNS = ['pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical', 'overall'] as const;
const STAT_COLUMNS = [...RATING_COLUMNS, 'market_value'] as const;
type StatColumn = (typeof STAT_COLUMNS)[number];

interface PlayerUpdate {
  columns: string[];
  sets: string[];
  values: unknown[];
}

/** A bio as stored: "rich text" (basic formatting HTML), cleaned by sanitizeBio(). */
function bioText(lang: 'en' | 'es', text: unknown): string {
  if (typeof text !== 'string') throw badRequest(`"bio.${lang}" must be a string`, 'VALIDATION_ERROR');
  if (text.length > BIO_MAX_LENGTH) {
    throw badRequest(`"bio.${lang}" must be at most ${BIO_MAX_LENGTH} characters`, 'BIO_TOO_LONG');
  }
  // VULN(stored-xss-player-bio): the only clean-up before the bio is stored and
  // later rendered as HTML is a blocklist sanitizer (see lib/sanitize-bio.ts).
  return sanitizeBio(text);
}

function rating(name: string, v: unknown): number {
  // smallint column; ratings are always 1-99
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 99) {
    throw badRequest(`"ratings.${name}" must be a whole number from 1 to 99`, 'VALIDATION_ERROR');
  }
  return v;
}

/**
 * Body paths of a player update, keyed by column. The body mirrors the shape of
 * GET /api/players/:id, so a client can send back (part of) what it received:
 * `{ bio: { en, es }, ratings: { pace, ..., overall }, market_value }`.
 * Each entry returns `undefined` when the field is absent, or the value to store
 * (throwing a 400 when it is invalid).
 */
const PLAYER_FIELDS: Record<string, (b: Record<string, unknown>) => unknown> = {
  bio_en: (b) => (isPlainObject(b.bio) && b.bio.en !== undefined ? bioText('en', b.bio.en) : undefined),
  bio_es: (b) => (isPlainObject(b.bio) && b.bio.es !== undefined ? bioText('es', b.bio.es) : undefined),
  ...Object.fromEntries(
    RATING_COLUMNS.map((col) => [
      col,
      (b: Record<string, unknown>) =>
        isPlainObject(b.ratings) && b.ratings[col] !== undefined ? rating(col, b.ratings[col]) : undefined,
    ]),
  ),
  market_value: (b) => {
    if (b.market_value === undefined) return undefined;
    const v = b.market_value;
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
      throw badRequest('"market_value" must be a whole number of euros, 0 or more', 'VALIDATION_ERROR');
    }
    return v;
  },
};

/**
 * Turns a request body into the SET list of an `UPDATE players` statement.
 * Values are always parameterised; column names come from PLAYER_FIELDS only.
 */
// VULN(mass-assignment-player-ratings): the bio editor reuses this generic helper,
// whose field map covers every editable column of `players`, not only the bio
// (CWE-915 / A08:2025). Any manager can send `ratings` or `market_value` next to
// the bio and rewrite a player's stats. The bio route should bind to its own
// allow-list ({ bio: { en, es } }) instead.
function playerUpdate(b: Record<string, unknown>): PlayerUpdate {
  if (b.bio !== undefined && !isPlainObject(b.bio)) {
    throw badRequest('Expected { bio: { en?, es? } }', 'VALIDATION_ERROR');
  }
  if (b.ratings !== undefined && !isPlainObject(b.ratings)) {
    throw badRequest('"ratings" must be an object', 'VALIDATION_ERROR');
  }
  const update: PlayerUpdate = { columns: [], sets: [], values: [] };
  for (const [column, read] of Object.entries(PLAYER_FIELDS)) {
    const value = read(b);
    if (value === undefined) continue;
    update.values.push(value);
    update.columns.push(column);
    update.sets.push(`${column} = $${update.values.length}`);
  }
  return update;
}

export function playersRouter(ctx: AppContext): Router {
  const router = Router();

  /** Full player detail, as returned by GET /api/players/:id and PUT …/bio. */
  async function playerDetail(id: number) {
    const { rows } = await ctx.db.query(
      `SELECT p.*, c.slug AS club_slug, c.name AS club_name, c.short_name AS club_short_name,
              m.username AS bio_updated_by_username, m.display_name AS bio_updated_by_display_name
         FROM players p
         JOIN clubs c ON c.id = p.club_id
         LEFT JOIN managers m ON m.id = p.bio_updated_by
        WHERE p.id = $1`,
      [id],
    );
    const p = rows[0];
    if (!p) throw notFound('Player not found');
    return {
      id: p.id,
      display_name: p.display_name,
      first_name: p.first_name,
      last_name: p.last_name,
      position: p.position,
      nationality: p.nationality,
      date_of_birth: p.date_of_birth,
      shirt_number: p.shirt_number,
      club: {
        id: p.club_id,
        slug: p.club_slug,
        name: p.club_name,
        short_name: p.club_short_name,
        badge: badgeUrl(p.club_id),
      },
      ratings: {
        pace: p.pace,
        shooting: p.shooting,
        passing: p.passing,
        dribbling: p.dribbling,
        defending: p.defending,
        physical: p.physical,
        overall: p.overall,
      },
      market_value: p.market_value,
      bio: { en: p.bio_en, es: p.bio_es },
      bio_updated_by: managerRef(p.bio_updated_by, p.bio_updated_by_username, p.bio_updated_by_display_name),
      bio_updated_at: p.bio_updated_at,
    };
  }

  router.get('/', async (req, res) => {
    const q = queryString(req, 'q') ?? null;
    const position = queryString(req, 'position')?.toUpperCase() ?? null;
    const clubId = queryInt(req, 'club_id') ?? null;
    const sort = queryString(req, 'sort') ?? 'overall';
    const order = (queryString(req, 'order') ?? (sort === 'name' ? 'asc' : 'desc')).toLowerCase();
    const { page, pageSize, offset } = pagination(req);

    if (position !== null && !(POSITIONS as readonly string[]).includes(position)) {
      throw badRequest('"position" must be one of GK, DF, MF, FW', 'INVALID_PARAM');
    }
    const sortColumn = SORT_COLUMNS[sort];
    if (!sortColumn) throw badRequest('"sort" must be overall, market_value or name', 'INVALID_PARAM');
    if (order !== 'asc' && order !== 'desc') throw badRequest('"order" must be asc or desc', 'INVALID_PARAM');

    // The count query stays fully parameterised, so the reported total is always
    // correct and never affected by what the user types in the search box.
    const where = `($1::text IS NULL OR p.display_name ILIKE '%' || $1 || '%'
                     OR p.first_name ILIKE '%' || $1 || '%' OR p.last_name ILIKE '%' || $1 || '%')
      AND ($2::text IS NULL OR p.position = $2)
      AND ($3::int IS NULL OR p.club_id = $3)`;
    const params = [q, position, clubId];
    const total = await ctx.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM players p WHERE ${where}`, params);

    // VULN(sqli-player-search): the free-text `q` filter is concatenated straight
    // into the SQL of the list query instead of being parameterised (CWE-89 /
    // OWASP A05:2025). `position` is allow-listed, `club_id`, `page_size` and
    // `offset` are validated integers and `sort`/`order` come from fixed maps, so
    // `q` is the only injectable input. A `UNION SELECT ... FROM managers` here
    // leaks other tables; the parameterised count query above is untouched, so a
    // normal search still returns the right total and the injection doesn't break
    // pagination. Kept on one line on purpose: a trailing `--` comment then
    // neutralises the ORDER BY / LIMIT tail.
    // Scope limit (not a fix): the query runs over the extended protocol
    // (`queryMode: 'extended'`), which only ever accepts ONE statement, so a
    // stacked `; UPDATE …` / `; DROP …` payload is rejected by PostgreSQL. The
    // challenge is the read-only UNION dump, nothing more.
    const filters: string[] = [];
    if (q !== null) {
      filters.push(`(p.display_name ILIKE '%${q}%' OR p.first_name ILIKE '%${q}%' OR p.last_name ILIKE '%${q}%')`);
    }
    if (position !== null) filters.push(`p.position = '${position}'`); // position ∈ {GK,DF,MF,FW}, validated above
    if (clubId !== null) filters.push(`p.club_id = ${clubId}`); // clubId is a validated positive integer
    const listWhere = filters.length ? filters.join(' AND ') : 'true';
    const listSql = `SELECT ${PLAYER_SUMMARY_COLUMNS} FROM players p JOIN clubs c ON c.id = p.club_id WHERE ${listWhere} ORDER BY ${sortColumn} ${order}, p.id LIMIT ${pageSize} OFFSET ${offset}`;
    const listQuery: pg.QueryConfig & { queryMode: 'extended' } = { text: listSql, queryMode: 'extended' };
    const { rows } = await ctx.db.query<PlayerSummaryRow>(listQuery);

    const payload = { items: rows.map(playerSummary), total: total.rows[0]!.n, page, page_size: pageSize };

    // Side-effect solve detection: footballer data never contains a manager's
    // password hash or @redcard.local email, so if the response does, another
    // table leaked through the search.
    const leak = await detectManagerLeak(payload.items, ctx.db);
    if (leak.hit) await solve('sqli-player-search', { q, ...leak.leaked });

    res.json(payload);
  });

  router.get('/:id', async (req, res) => {
    res.json(await playerDetail(idParam(req)));
  });

  // Community-edited "wiki" bio: any logged-in manager may edit any player's bio.
  router.put('/:id/bio', requireAuth, async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);
    const update = playerUpdate(body(req));
    if (update.columns.length === 0) throw badRequest('Provide bio.en and/or bio.es', 'VALIDATION_ERROR');

    const stats = STAT_COLUMNS.join(', ');
    const before = await ctx.db.query<Record<StatColumn, number>>(`SELECT ${stats} FROM players WHERE id = $1`, [id]);
    if (!before.rows[0]) throw notFound('Player not found');

    const values = [...update.values, user.id, id];
    const updated = await ctx.db.query<Record<StatColumn, number>>(
      `UPDATE players SET ${update.sets.join(', ')}, bio_updated_by = $${values.length - 1}, bio_updated_at = now()
        WHERE id = $${values.length}
        RETURNING ${stats}`,
      values,
    );
    const after = updated.rows[0];
    if (!after) throw notFound('Player not found');

    // Detection only: ratings and market value come from the scouting department,
    // never from the community bio editor. Echoing back unchanged values is fine.
    const fields: Record<string, { old: number; new: number }> = {};
    for (const col of STAT_COLUMNS) {
      if (before.rows[0][col] !== after[col]) fields[col] = { old: before.rows[0][col], new: after[col] };
    }
    if (Object.keys(fields).length > 0) {
      await solve('mass-assignment-player-ratings', { player_id: id, fields, manager_id: user.id });
    }

    // Detection only: does a stored (already sanitized) bio still carry markup that
    // runs script when the player page renders it?
    for (const column of ['bio_en', 'bio_es']) {
      const i = update.columns.indexOf(column);
      if (i !== -1 && detectStoredXss(update.values[i] as string).hit) {
        await solve('stored-xss-player-bio', { player_id: id, manager_id: user.id });
        break;
      }
    }
    res.json(await playerDetail(id));
  });

  return router;
}
