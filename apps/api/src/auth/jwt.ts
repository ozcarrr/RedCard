import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { AuthUser } from './types.ts';

export const TOKEN_TTL = '24h';

interface TokenPayload {
  sub: number;
  username: string;
  role: AuthUser['role'];
}

/** A verified token: the manager it names, plus its `jti` and `iat` claims if present. */
export interface VerifiedToken extends AuthUser {
  /** The token's `jti` claim (session id). */
  jti?: string;
  /** The token's `iat` claim (issued at, seconds since the epoch). */
  iat?: number;
}

export interface SignedToken {
  token: string;
  /** Random session id embedded as the `jti` claim. */
  jti: string;
}

/**
 * HS256 JWT with payload `{ sub: managerId, username, role }`, valid for 24 h.
 * A random `jti` is added as a session id. The caller records the token in
 * `issued_tokens` with recordIssuedToken() (registry.ts).
 */
export function signToken(user: AuthUser, secret: string): SignedToken {
  const payload: TokenPayload = { sub: user.id, username: user.username, role: user.role };
  const jti = randomUUID();
  const token = jwt.sign(payload, secret, { algorithm: 'HS256', expiresIn: TOKEN_TTL, jwtid: jti });
  return { token, jti };
}

/** Verifies signature (HS256 only) and expiry. Returns null for any invalid token. */
export function verifyToken(token: string, secret: string): VerifiedToken | null {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const { sub, username, role, jti, iat } = decoded as Record<string, unknown>;
    const id = typeof sub === 'number' ? sub : Number(sub);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (typeof username !== 'string') return null;
    if (role !== 'manager' && role !== 'admin') return null;
    return {
      id,
      username,
      role,
      jti: typeof jti === 'string' ? jti : undefined,
      iat: typeof iat === 'number' && Number.isFinite(iat) ? iat : undefined,
    };
  } catch {
    return null;
  }
}
