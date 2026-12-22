-- RedCard! migration 004: match predictions, the season clock and leaderboards (v0.3 "Matchday").
--
-- Season clock. The seed season is fixed in time (fixtures 2026-08-14 … 2027-05-02,
-- results up to 2026-12-19). So that an install made later doesn't see the whole
-- season in the past, the app runs on a "season now":
--
--   season_now = real now - (season_started_at - season_anchor)
--
-- i.e. the moment the database was seeded maps to the seed's anchor date and the
-- season clock then ticks in real time. load-seed.ts writes both values when it
-- loads the seed (so `db:reset` re-anchors). The rows inserted here only matter
-- for databases seeded before this migration existed: their clock starts now.
CREATE TABLE app_meta (
  key    text PRIMARY KEY,
  value  text NOT NULL
);

INSERT INTO app_meta (key, value) VALUES
  ('season_anchor', '2026-12-20T12:00:00Z'),
  ('season_started_at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  -- Secret per-install salt for the scores of fixtures settled by the season clock
  -- (src/lib/season-clock.ts), so results can't be computed from the public source.
  -- load-seed.ts writes a new one on every seed load; never exposed by the API.
  ('settle_salt', replace(gen_random_uuid()::text, '-', ''))
ON CONFLICT (key) DO NOTHING;

-- Season time for a given real time. Without the app_meta rows the clocks coincide.
CREATE FUNCTION season_now(real_now timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE AS $$
  SELECT real_now + COALESCE(
    (SELECT value::timestamptz FROM app_meta WHERE key = 'season_anchor')
      - (SELECT value::timestamptz FROM app_meta WHERE key = 'season_started_at'),
    interval '0');
$$;

-- Points for one prediction: exact score 3, correct outcome (home win / draw / away win) 1, else 0.
CREATE FUNCTION prediction_points(pred_home int, pred_away int, home_goals int, away_goals int) RETURNS int
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN pred_home = home_goals AND pred_away = away_goals THEN 3
    WHEN sign(pred_home - pred_away) = sign(home_goals - away_goals) THEN 1
    ELSE 0
  END;
$$;

CREATE TABLE predictions (
  id          serial PRIMARY KEY,
  manager_id  integer NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
  fixture_id  integer NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  home_goals  integer NOT NULL CHECK (home_goals BETWEEN 0 AND 20),
  away_goals  integer NOT NULL CHECK (away_goals BETWEEN 0 AND 20),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  points      integer,          -- NULL until the fixture is finished
  UNIQUE (manager_id, fixture_id)
);
CREATE INDEX predictions_fixture_id_idx ON predictions (fixture_id);

-- Lazy settling looks for scheduled fixtures whose kickoff has passed.
CREATE INDEX fixtures_scheduled_kickoff_idx ON fixtures (kickoff) WHERE status = 'scheduled';
