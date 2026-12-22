-- RedCard! migration 006 (v0.3 "Matchday"): share links.
--
-- Short links such as /s/Ab3dE9xQ that point at a page inside the app. `code`
-- is 8 random base62 characters (apps/api/src/routes/share.ts). `target_path`
-- is a relative in-app path that passed the share-path allow-list
-- (apps/api/src/lib/share-path.ts); the redirect checks it again before use.
CREATE TABLE share_links (
  code        text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9]{8}$'),
  target_path text NOT NULL CHECK (char_length(target_path) BETWEEN 1 AND 200),
  created_by  integer REFERENCES managers(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  hits        integer NOT NULL DEFAULT 0
);
-- One link per (creator, path): sharing the same page again reuses it.
CREATE UNIQUE INDEX share_links_creator_path_idx ON share_links (created_by, target_path)
  WHERE created_by IS NOT NULL;
-- "Your links" and the per-day quota.
CREATE INDEX share_links_creator_created_idx ON share_links (created_by, created_at DESC);
