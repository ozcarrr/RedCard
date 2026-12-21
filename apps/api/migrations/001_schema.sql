-- RedCard! v0.1 schema (docs/architecture.md §3).
-- Seed ids are inserted explicitly; load-seed.ts resets the sequences afterwards.
--
-- Note for challenge authors: there is deliberately NO `CHECK (budget >= 0)` on
-- managers.budget. The planned race-condition challenge needs a double spend to
-- be able to push a budget below zero once the row lock in the buy route is removed.

CREATE TABLE leagues (
  id          serial PRIMARY KEY,
  slug        text NOT NULL UNIQUE,
  name        text NOT NULL,
  country     text NOT NULL,
  season      text NOT NULL,
  source_url  text
);

CREATE TABLE clubs (
  id               serial PRIMARY KEY,
  slug             text NOT NULL UNIQUE,
  name             text NOT NULL,
  short_name       text NOT NULL,
  league_id        integer NOT NULL REFERENCES leagues(id),
  city             text,
  stadium          text,
  founded          integer,
  color_primary    text NOT NULL,
  color_secondary  text NOT NULL,
  badge_path       text,          -- relative to packages/seed, e.g. badges/<slug>.svg
  badge_url        text           -- NULL in v0.1 (future "import badge from URL")
);
CREATE INDEX clubs_league_id_idx ON clubs (league_id);

CREATE TABLE managers (
  id                 serial PRIMARY KEY,
  username           text NOT NULL UNIQUE,
  email              text NOT NULL UNIQUE,
  display_name       text NOT NULL,
  role               text NOT NULL DEFAULT 'manager' CHECK (role IN ('manager', 'admin')),
  password_hash      text NOT NULL,  -- unsalted MD5 hex (VULN weak-password-hashing)
  budget             bigint NOT NULL DEFAULT 100000000,
  favourite_club_id  integer REFERENCES clubs(id) ON DELETE SET NULL,
  locale             text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'es')),
  bio                text,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE players (
  id              serial PRIMARY KEY,
  club_id         integer NOT NULL REFERENCES clubs(id),
  first_name      text NOT NULL,
  last_name       text NOT NULL,
  display_name    text NOT NULL,
  position        text NOT NULL CHECK (position IN ('GK', 'DF', 'MF', 'FW')),
  nationality     text NOT NULL,
  date_of_birth   date NOT NULL,
  shirt_number    integer,
  pace            smallint NOT NULL,
  shooting        smallint NOT NULL,
  passing         smallint NOT NULL,
  dribbling       smallint NOT NULL,
  defending       smallint NOT NULL,
  physical        smallint NOT NULL,
  overall         smallint NOT NULL,
  market_value    bigint NOT NULL,
  bio_en          text NOT NULL DEFAULT '',
  bio_es          text NOT NULL DEFAULT '',
  bio_updated_by  integer REFERENCES managers(id) ON DELETE SET NULL,
  bio_updated_at  timestamptz
);
CREATE INDEX players_club_id_idx ON players (club_id);
CREATE INDEX players_position_idx ON players (position);
CREATE INDEX players_overall_idx ON players (overall DESC);
CREATE INDEX players_market_value_idx ON players (market_value DESC);

CREATE TABLE squads (
  id          serial PRIMARY KEY,
  manager_id  integer NOT NULL UNIQUE REFERENCES managers(id) ON DELETE CASCADE,
  name        text NOT NULL,
  formation   text NOT NULL DEFAULT '4-4-2',
  is_private  boolean NOT NULL DEFAULT false
);

CREATE TABLE squad_players (
  squad_id   integer NOT NULL REFERENCES squads(id) ON DELETE CASCADE,
  player_id  integer NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  PRIMARY KEY (squad_id, player_id)
);
CREATE INDEX squad_players_player_id_idx ON squad_players (player_id);

CREATE TABLE scouting_notes (
  id          serial PRIMARY KEY,
  manager_id  integer NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
  player_id   integer NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  title       text NOT NULL,
  body        text NOT NULL,
  visibility  text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scouting_notes_manager_id_idx ON scouting_notes (manager_id);
CREATE INDEX scouting_notes_player_id_idx ON scouting_notes (player_id);
CREATE INDEX scouting_notes_public_idx ON scouting_notes (created_at DESC) WHERE visibility = 'public';

CREATE TABLE fixtures (
  id            serial PRIMARY KEY,
  league_id     integer NOT NULL REFERENCES leagues(id),
  matchday      integer NOT NULL,
  kickoff       timestamptz NOT NULL,
  home_club_id  integer NOT NULL REFERENCES clubs(id),
  away_club_id  integer NOT NULL REFERENCES clubs(id),
  status        text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'finished')),
  home_goals    integer,
  away_goals    integer
);
CREATE INDEX fixtures_league_matchday_idx ON fixtures (league_id, matchday);
CREATE INDEX fixtures_home_club_idx ON fixtures (home_club_id);
CREATE INDEX fixtures_away_club_idx ON fixtures (away_club_id);

CREATE TABLE transfer_listings (
  id                 serial PRIMARY KEY,
  player_id          integer NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  seller_manager_id  integer REFERENCES managers(id) ON DELETE CASCADE,  -- NULL = the club sells
  asking_price       bigint NOT NULL CHECK (asking_price > 0),
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'sold', 'withdrawn')),
  created_at         timestamptz NOT NULL DEFAULT now(),
  buyer_manager_id   integer REFERENCES managers(id) ON DELETE SET NULL,
  sold_at            timestamptz
);
CREATE INDEX transfer_listings_status_idx ON transfer_listings (status, created_at DESC);
CREATE INDEX transfer_listings_player_id_idx ON transfer_listings (player_id);
CREATE INDEX transfer_listings_seller_idx ON transfer_listings (seller_manager_id);

-- Challenge solve state. Rows are synced from challenges/*.yaml at startup;
-- `db:reset` drops them, so every challenge starts unsolved again.
CREATE TABLE challenges (
  id              text PRIMARY KEY,
  solved_at       timestamptz,
  solved_context  jsonb
);

-- Phase 3: AI scout conversation log.
CREATE TABLE scout_messages (
  id          serial PRIMARY KEY,
  manager_id  integer NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
  role        text NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content     text NOT NULL,
  tool_name   text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scout_messages_manager_idx ON scout_messages (manager_id, created_at);

-- Phase 3: reports written by the Sporting Director bot.
CREATE TABLE director_reports (
  id            serial PRIMARY KEY,
  player_id     integer NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  requested_by  integer REFERENCES managers(id) ON DELETE SET NULL,
  report        text NOT NULL,
  visibility    text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX director_reports_player_idx ON director_reports (player_id, created_at DESC);
