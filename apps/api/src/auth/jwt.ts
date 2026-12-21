import jwt from 'jsonwebtoken';
import type { AuthUser } from './types.ts';

export const TOKEN_TTL = '24h';

interface TokenPayload {
  sub: number;
  username: string;
  role: AuthUser['role'];
}

/** HS256 JWT with payload `{ sub: managerId, username, role }`, valid for 24 h. */
export function signToken(user: AuthUser, secret: string): string {
  const payload: TokenPayload = { sub: user.id, username: user.username, role: user.role };
  return jwt.sign(payload, secret, { algorithm: 'HS256', expiresIn: TOKEN_TTL });
}

/** Verifies signature (HS256 only) and expiry. Returns null for any invalid token. */
export function verifyToken(token: string, secret: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const { sub, username, role } = decoded as Record<string, unknown>;
    const id = typeof sub === 'number' ? sub : Number(sub);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (typeof username !== 'string') return null;
    if (role !== 'manager' && role !== 'admin') return null;
    return { id, username, role };
  } catch {
    return null;
  }
}
