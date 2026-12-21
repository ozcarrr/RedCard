// Issued-token registry (`issued_tokens`, migrations 002 + 003).
//
// Every token the server signs (register / login) is recorded as
// sha256(token string). The auth middleware uses this to tell tokens the server
// issued from tokens a client minted itself with the cracked weak secret (the
// `jwt-weak-secret` challenge). The registry never decides whether a token is
// *valid*: the signature and expiry checks in jwt.ts do that.
import { createHash } from 'node:crypto';
import type { Queryable } from '../db/pool.ts';
import type { SignedToken } from './jwt.ts';

/**
 * The migration that created the hash registry. Its `schema_migrations.applied_at`
 * is the registry's epoch: `db:reset` drops and recreates the schema, so it moves
 * forward on every reset, and on an upgrade it is the moment hashes started
 * being recorded.
 */
export const REGISTRY_MIGRATION = '003_issued_token_hashes.sql';

/**
 * Rows older than this are deleted on each insert. Tokens expire after 24 h and
 * expiry is checked before the registry, so an older row can never match a
 * token that is still accepted.
 */
const PRUNE_AFTER = '25 hours';

/** Hex sha256 of the exact token string, as sent by the client. */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Records a token the server just signed, and prunes long-expired rows. */
export async function recordIssuedToken(db: Queryable, signed: SignedToken, managerId: number): Promise<void> {
  await db.query(
    `WITH pruned AS (DELETE FROM issued_tokens WHERE issued_at < now() - $4::interval)
     INSERT INTO issued_tokens (jti, manager_id, token_hash) VALUES ($1, $2, $3)`,
    [signed.jti, managerId, tokenHash(signed.token), PRUNE_AFTER],
  );
}

/**
 * - `issued`: byte-identical to a token the server signed.
 * - `stale`: not in the registry, but its `iat` is older than the registry (or
 *   missing), so it may simply have been issued before a `db:reset` or an
 *   upgrade emptied the registry. Rejected so the client logs in again.
 * - `forged`: validly signed, issued after the registry was created, yet never
 *   issued by the server: the client signed it itself.
 */
export type TokenOrigin = 'issued' | 'stale' | 'forged';

/**
 * Classifies a token whose signature and expiry have already been verified.
 * One round trip; the epoch is read fresh every time (not cached) because
 * `db:reset` usually runs in another process, and a stale cached epoch would
 * reopen the false solve this check exists to prevent.
 */
export async function tokenOrigin(db: Queryable, token: string, iat: number | undefined): Promise<TokenOrigin> {
  const { rows } = await db.query<{ issued: boolean; epoch: Date | null }>(
    `SELECT EXISTS (SELECT 1 FROM issued_tokens WHERE token_hash = $1) AS issued,
            (SELECT applied_at FROM schema_migrations WHERE filename = $2) AS epoch`,
    [tokenHash(token), REGISTRY_MIGRATION],
  );
  const row = rows[0];
  if (row?.issued) return 'issued';
  if (iat === undefined) return 'stale';
  // `iat` has whole-second precision; compare against the epoch's second.
  if (row?.epoch && iat < Math.floor(row.epoch.getTime() / 1000)) return 'stale';
  return 'forged';
}
