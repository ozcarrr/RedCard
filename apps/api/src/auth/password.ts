import { createHash } from 'node:crypto';

// VULN(weak-password-hashing): unsalted MD5. Fast to brute-force, and identical
// passwords produce identical hashes (rainbow tables work). Chained with
// `sqli-player-search`: dump the hashes, crack the weak ones, then log in. The
// solve is detected in the POST /api/auth/login handler (routes/auth.ts,
// detectCrackedLogin).
export function hashPassword(password: string): string {
  return createHash('md5').update(password, 'utf8').digest('hex');
}

export function verifyPassword(password: string, storedHash: string): boolean {
  return hashPassword(password) === storedHash;
}
