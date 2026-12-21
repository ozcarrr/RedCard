import { createHash } from 'node:crypto';

// VULN(weak-password-hashing): unsalted MD5. Fast to brute-force, and identical
// passwords produce identical hashes (rainbow tables work). Planned challenge,
// chained with SQL injection: dump the hashes, then crack the weak ones.
export function hashPassword(password: string): string {
  return createHash('md5').update(password, 'utf8').digest('hex');
}

export function verifyPassword(password: string, storedHash: string): boolean {
  return hashPassword(password) === storedHash;
}
