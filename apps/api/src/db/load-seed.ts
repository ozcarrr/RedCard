// Loads the committed seed data (packages/seed/data/*.json) into an empty,
// freshly migrated database. Everything runs in one transaction, with one
// `INSERT … SELECT FROM unnest(...)` per table (≈10 round trips in total).
// Seed ids are kept; sequences are moved past them afterwards.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { hashPassword } from '../auth/password.ts';
import { SEED_DATA_DIR } from '../paths.ts';
import { DEFAULT_SEASON_ANCHOR } from '../lib/season-clock.ts';

// ---- seed file shapes (see packages/seed/README.md) ------------------------
interface SeedLeague {
  id: number;
  slug: string;
  name: string;
  country: string;
  season: string;
  source_url: string | null;
}
interface SeedClub {
  id: number;
  slug: string;
  name: string;
  short_name: string;
  league_id: number;
  city: string | null;
  stadium: string | null;
  founded: number | null;
  colors: { primary: string; secondary: string };
  badge: string;
}
interface SeedPlayer {
  id: number;
  club_id: number;
  first_name: string;
  last_name: string;
  display_name: string;
  position: string;
  nationality: string;
  date_of_birth: string;
  shirt_number: number | null;
  ratings: {
    pace: number;
    shooting: number;
    passing: number;
    dribbling: number;
    defending: number;
    physical: number;
    overall: number;
  };
  market_value: number;
  bio: { en: string; es: string };
}
interface SeedManager {
  id: number;
  username: string;
  email: string;
  display_name: string;
  role: 'admin' | 'manager';
  /** Plaintext; `null` (the admin) = generated per install, see seedPassword(). */
  password: string | null;
  budget: number;
  favourite_club_id: number | null;
  locale: 'en' | 'es';
  bio: string | null;
}
interface SeedSquad {
  id: number;
  manager_id: number;
  name: string;
  formation: string;
  is_private: boolean;
  player_ids: number[];
}
interface SeedNote {
  id: number;
  manager_id: number;
  player_id: number;
  title: string;
  body: string;
  visibility: 'private' | 'public';
  created_at: string;
}
interface SeedFixture {
  id: number;
  league_id: number;
  matchday: number;
  kickoff: string;
  home_club_id: number;
  away_club_id: number;
  status: string;
  home_goals: number | null;
  away_goals: number | null;
}
interface SeedPrediction {
  id: number;
  manager_id: number;
  fixture_id: number;
  home_goals: number;
  away_goals: number;
  created_at: string;
}
interface SeedMeta {
  /** Instant the season clock maps the seeding moment to (lib/season-clock.ts). */
  season_anchor?: string;
}
interface SeedListing {
  id: number;
  player_id: number;
  seller_manager_id: number | null;
  asking_price: number;
  status: string;
  created_at: string;
}

export interface SeedData {
  leagues: SeedLeague[];
  clubs: SeedClub[];
  players: SeedPlayer[];
  managers: SeedManager[];
  squads: SeedSquad[];
  scouting_notes: SeedNote[];
  fixtures: SeedFixture[];
  transfer_listings: SeedListing[];
  predictions: SeedPrediction[];
  meta: SeedMeta;
}

async function readJson<T>(name: string, dir: string): Promise<T> {
  const file = path.join(dir, `${name}.json`);
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (err) {
    throw new Error(`Cannot read seed file ${file}: ${(err as Error).message}`, { cause: err });
  }
}

export async function readSeedData(dir: string = SEED_DATA_DIR): Promise<SeedData> {
  const [leagues, clubs, players, managers, squads, scouting_notes, fixtures, transfer_listings, predictions, meta] =
    await Promise.all([
      readJson<SeedLeague[]>('leagues', dir),
      readJson<SeedClub[]>('clubs', dir),
      readJson<SeedPlayer[]>('players', dir),
      readJson<SeedManager[]>('managers', dir),
      readJson<SeedSquad[]>('squads', dir),
      readJson<SeedNote[]>('scouting_notes', dir),
      readJson<SeedFixture[]>('fixtures', dir),
      readJson<SeedListing[]>('transfer_listings', dir),
      readJson<SeedPrediction[]>('predictions', dir),
      readJson<SeedMeta>('meta', dir),
    ]);
  return { leagues, clubs, players, managers, squads, scouting_notes, fixtures, transfer_listings, predictions, meta };
}

/**
 * Bulk insert: `INSERT INTO t (c1, c2) SELECT * FROM unnest($1::type[], $2::type[])`.
 * `columns` maps column name → Postgres type; `rows` are tuples in the same order.
 */
async function bulkInsert(
  client: pg.PoolClient,
  table: string,
  columns: Record<string, string>,
  rows: unknown[][],
): Promise<void> {
  if (rows.length === 0) return;
  const names = Object.keys(columns);
  const types = Object.values(columns);
  const arrays = names.map((_, i) => rows.map((r) => r[i] ?? null));
  const params = types.map((t, i) => `$${i + 1}::${t}[]`).join(', ');
  await client.query(`INSERT INTO ${table} (${names.join(', ')}) SELECT * FROM unnest(${params})`, arrays);
}

/**
 * Plaintext password for a seed manager. The committed seed data has no admin
 * password (`null`), so the repo doesn't hand out the admin login: it comes from
 * REDCARD_ADMIN_PASSWORD if set, otherwise a random one is generated per
 * install. The value is only printed with REDCARD_PRINT_ADMIN_PASSWORD=1.
 */
function seedPassword(m: SeedManager, env: NodeJS.ProcessEnv = process.env): string {
  if (m.password !== null) return m.password;
  const fromEnv = env.REDCARD_ADMIN_PASSWORD;
  if (fromEnv) {
    console.log(`[seed] password for "${m.username}" taken from REDCARD_ADMIN_PASSWORD.`);
    return fromEnv;
  }
  const generated = randomBytes(18).toString('base64url');
  if (env.REDCARD_PRINT_ADMIN_PASSWORD === '1') {
    console.log(`[seed] generated password for "${m.username}": ${generated}`);
  } else {
    console.log(
      `[seed] generated a random password for "${m.username}" (not shown; set REDCARD_ADMIN_PASSWORD or REDCARD_PRINT_ADMIN_PASSWORD=1).`,
    );
  }
  return generated;
}

const SERIAL_TABLES = [
  'leagues',
  'clubs',
  'managers',
  'players',
  'squads',
  'scouting_notes',
  'fixtures',
  'transfer_listings',
  'predictions',
] as const;

export async function loadSeed(pool: pg.Pool, dir: string = SEED_DATA_DIR): Promise<void> {
  const started = Date.now();
  const seed = await readSeedData(dir);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await bulkInsert(
      client,
      'leagues',
      { id: 'int', slug: 'text', name: 'text', country: 'text', season: 'text', source_url: 'text' },
      seed.leagues.map((l) => [l.id, l.slug, l.name, l.country, l.season, l.source_url]),
    );

    await bulkInsert(
      client,
      'clubs',
      {
        id: 'int',
        slug: 'text',
        name: 'text',
        short_name: 'text',
        league_id: 'int',
        city: 'text',
        stadium: 'text',
        founded: 'int',
        color_primary: 'text',
        color_secondary: 'text',
        badge_path: 'text',
      },
      seed.clubs.map((c) => [
        c.id,
        c.slug,
        c.name,
        c.short_name,
        c.league_id,
        c.city,
        c.stadium,
        c.founded,
        c.colors.primary,
        c.colors.secondary,
        c.badge,
      ]),
    );

    await bulkInsert(
      client,
      'managers',
      {
        id: 'int',
        username: 'text',
        email: 'text',
        display_name: 'text',
        role: 'text',
        password_hash: 'text',
        budget: 'bigint',
        favourite_club_id: 'int',
        locale: 'text',
        bio: 'text',
      },
      seed.managers.map((m) => [
        m.id,
        m.username,
        m.email,
        m.display_name,
        m.role,
        hashPassword(seedPassword(m)),
        m.budget,
        m.favourite_club_id,
        m.locale,
        m.bio,
      ]),
    );

    await bulkInsert(
      client,
      'players',
      {
        id: 'int',
        club_id: 'int',
        first_name: 'text',
        last_name: 'text',
        display_name: 'text',
        position: 'text',
        nationality: 'text',
        date_of_birth: 'date',
        shirt_number: 'int',
        pace: 'smallint',
        shooting: 'smallint',
        passing: 'smallint',
        dribbling: 'smallint',
        defending: 'smallint',
        physical: 'smallint',
        overall: 'smallint',
        market_value: 'bigint',
        bio_en: 'text',
        bio_es: 'text',
      },
      seed.players.map((p) => [
        p.id,
        p.club_id,
        p.first_name,
        p.last_name,
        p.display_name,
        p.position,
        p.nationality,
        p.date_of_birth,
        p.shirt_number,
        p.ratings.pace,
        p.ratings.shooting,
        p.ratings.passing,
        p.ratings.dribbling,
        p.ratings.defending,
        p.ratings.physical,
        p.ratings.overall,
        p.market_value,
        p.bio.en,
        p.bio.es,
      ]),
    );

    await bulkInsert(
      client,
      'squads',
      { id: 'int', manager_id: 'int', name: 'text', formation: 'text', is_private: 'boolean' },
      seed.squads.map((s) => [s.id, s.manager_id, s.name, s.formation, s.is_private]),
    );

    await bulkInsert(
      client,
      'squad_players',
      { squad_id: 'int', player_id: 'int' },
      seed.squads.flatMap((s) => s.player_ids.map((pid) => [s.id, pid])),
    );

    await bulkInsert(
      client,
      'scouting_notes',
      {
        id: 'int',
        manager_id: 'int',
        player_id: 'int',
        title: 'text',
        body: 'text',
        visibility: 'text',
        created_at: 'timestamptz',
      },
      seed.scouting_notes.map((n) => [n.id, n.manager_id, n.player_id, n.title, n.body, n.visibility, n.created_at]),
    );

    await bulkInsert(
      client,
      'fixtures',
      {
        id: 'int',
        league_id: 'int',
        matchday: 'int',
        kickoff: 'timestamptz',
        home_club_id: 'int',
        away_club_id: 'int',
        status: 'text',
        home_goals: 'int',
        away_goals: 'int',
      },
      seed.fixtures.map((f) => [
        f.id,
        f.league_id,
        f.matchday,
        f.kickoff,
        f.home_club_id,
        f.away_club_id,
        f.status,
        f.home_goals,
        f.away_goals,
      ]),
    );

    await bulkInsert(
      client,
      'transfer_listings',
      {
        id: 'int',
        player_id: 'int',
        seller_manager_id: 'int',
        asking_price: 'bigint',
        status: 'text',
        created_at: 'timestamptz',
      },
      seed.transfer_listings.map((t) => [t.id, t.player_id, t.seller_manager_id, t.asking_price, t.status, t.created_at]),
    );

    await bulkInsert(
      client,
      'predictions',
      {
        id: 'int',
        manager_id: 'int',
        fixture_id: 'int',
        home_goals: 'int',
        away_goals: 'int',
        created_at: 'timestamptz',
        updated_at: 'timestamptz',
      },
      seed.predictions.map((p) => [p.id, p.manager_id, p.fixture_id, p.home_goals, p.away_goals, p.created_at, p.created_at]),
    );
    // Seed predictions on already-finished fixtures get their points now; the
    // others are scored when the season clock settles their fixture.
    await client.query(
      `UPDATE predictions p
          SET points = prediction_points(p.home_goals, p.away_goals, f.home_goals, f.away_goals)
         FROM fixtures f
        WHERE f.id = p.fixture_id AND f.status = 'finished'`,
    );

    // Season clock: this moment maps to the seed's anchor date (re-anchored by db:reset).
    // A fresh secret salt for the results of fixtures settled from now on (season-clock.ts).
    await client.query(
      `INSERT INTO app_meta (key, value) VALUES
         ('season_anchor', $1),
         ('season_started_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
         ('settle_salt', $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [seed.meta.season_anchor ?? DEFAULT_SEASON_ANCHOR, randomBytes(16).toString('hex')],
    );

    for (const table of SERIAL_TABLES) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM ${table}`,
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  console.log(
    `[seed] loaded ${seed.leagues.length} leagues, ${seed.clubs.length} clubs, ${seed.players.length} players, ` +
      `${seed.managers.length} managers, ${seed.squads.length} squads, ${seed.scouting_notes.length} notes, ` +
      `${seed.fixtures.length} fixtures, ${seed.transfer_listings.length} listings, ` +
      `${seed.predictions.length} predictions in ${Date.now() - started} ms`,
  );
}
