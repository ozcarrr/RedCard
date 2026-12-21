-- RedCard! migration 003: identify issued tokens by their exact bytes.
--
-- Migration 002 recorded each token's `jti`. That missed the most common way to
-- forge a token: decode your own, change `sub` / `role` and re-sign it with the
-- cracked secret. The `jti` is copied along, so it still looks "issued". From
-- now on the registry stores sha256(token string) and the auth middleware looks
-- that up: anything that isn't byte-identical to a token the server signed is a
-- forgery.
--
-- When this migration ran is also the registry's "epoch" (see
-- apps/api/src/auth/registry.ts). Tokens with an `iat` older than that predate the
-- registry (signed before an upgrade, or before a `db:reset` emptied the table),
-- so the middleware rejects them with 401 instead of counting them as forged.
-- Rows from before this migration have no hash and are no longer looked up.
ALTER TABLE issued_tokens ADD COLUMN token_hash text;
CREATE UNIQUE INDEX issued_tokens_token_hash_idx ON issued_tokens (token_hash);
-- Old rows are pruned on insert (tokens live 24 h).
CREATE INDEX issued_tokens_issued_at_idx ON issued_tokens (issued_at);
