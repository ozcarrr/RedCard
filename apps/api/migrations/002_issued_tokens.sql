-- RedCard! migration 002: issued token registry.
--
-- Every JWT the server signs (register / login) records its `jti` here. The auth
-- middleware checks that an incoming token's `jti` is a row it knows. This is the
-- hook for the `jwt-weak-secret` challenge: a token with a valid signature but an
-- unknown (or missing) `jti` can only be one an attacker minted themselves, which
-- is possible once the weak fallback secret has been cracked.
CREATE TABLE issued_tokens (
  jti        text PRIMARY KEY,
  manager_id integer REFERENCES managers(id) ON DELETE CASCADE,
  issued_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX issued_tokens_manager_idx ON issued_tokens (manager_id);
