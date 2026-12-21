// Side-effect detector for `sqli-player-search`.
//
// The player search only ever returns footballer data. If a response ever
// contains a value that lives exclusively in the `managers` table — a bcrypt-
// less MD5 password hash, or a `@redcard.local` account email — then data from
// another table has leaked into the result, which only a SQL-injection payload
// (e.g. a UNION SELECT against `managers`) can achieve. Normal searches never
// trigger this because fictional player data never contains those strings.
import { getPool, type Queryable } from '../../db/pool.ts';

interface ManagerSecrets {
  hashes: Set<string>;
  emails: Set<string>;
  at: number;
}

const CACHE_TTL_MS = 5_000;
let cache: ManagerSecrets | undefined;

async function managerSecrets(db: Queryable): Promise<ManagerSecrets> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache;
  const { rows } = await db.query<{ email: string; password_hash: string }>(
    'SELECT email, password_hash FROM managers',
  );
  cache = {
    hashes: new Set(rows.map((r) => r.password_hash).filter(Boolean)),
    emails: new Set(rows.map((r) => r.email).filter(Boolean)),
    at: now,
  };
  return cache;
}

export interface ManagerLeak {
  hit: boolean;
  /** A short, non-sensitive sample describing what leaked (for solve context). */
  leaked?: { emails: number; hashes: number; first_email?: string };
}

/**
 * Returns `{ hit: true, ... }` when the serialised payload contains any
 * manager password hash or `@redcard.local` email. `db` defaults to the shared
 * pool; pass the request's pool so tests and the app share the cache.
 */
export async function detectManagerLeak(payload: unknown, db: Queryable = getPool()): Promise<ManagerLeak> {
  const serialised = JSON.stringify(payload ?? null);
  const { hashes, emails } = await managerSecrets(db);

  let hashHits = 0;
  for (const h of hashes) if (serialised.includes(h)) hashHits += 1;

  let emailHits = 0;
  let firstEmail: string | undefined;
  for (const e of emails) {
    if (serialised.includes(e)) {
      emailHits += 1;
      firstEmail ??= e;
    }
  }

  if (hashHits === 0 && emailHits === 0) return { hit: false };
  return { hit: true, leaked: { emails: emailHits, hashes: hashHits, first_email: firstEmail } };
}

/** Test helper: forget the cached secrets (e.g. after a db reset). */
export function resetManagerLeakCache(): void {
  cache = undefined;
}
