-- RedCard! migration 008 (v0.3 "Matchday"): community score corrections.
--
-- Any manager can propose a corrected score for a finished fixture. Once enough
-- managers have confirmed it (CONFIRMATIONS_NEEDED in routes/corrections.ts) the
-- fixture's result changes and the predictions on it are scored again.
CREATE TABLE score_corrections (
  id             serial PRIMARY KEY,
  fixture_id     integer NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  proposed_by    integer NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
  home_goals     integer NOT NULL CHECK (home_goals BETWEEN 0 AND 20),
  away_goals     integer NOT NULL CHECK (away_goals BETWEEN 0 AND 20),
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'withdrawn')),
  confirmations  integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  decided_at     timestamptz
);
-- One open correction per fixture.
CREATE UNIQUE INDEX score_corrections_one_open_idx ON score_corrections (fixture_id) WHERE status = 'open';
CREATE INDEX score_corrections_fixture_idx ON score_corrections (fixture_id);

-- Who confirmed what, and when.
CREATE TABLE score_correction_confirmations (
  id             serial PRIMARY KEY,
  correction_id  integer NOT NULL REFERENCES score_corrections(id) ON DELETE CASCADE,
  manager_id     integer NOT NULL REFERENCES managers(id) ON DELETE CASCADE,
  confirmed_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX score_correction_confirmations_idx ON score_correction_confirmations (correction_id, manager_id);
