// requireAuth / requireAdmin. createApp() stores the app's config (JWT secret)
// and database pool in `app.locals`, so tests can inject their own and the
// token registry is read from the same pool as the routes.
import type { Request, RequestHandler } from 'express';
import type pg from 'pg';
import type { Config } from '../config.ts';
import { forbidden, unauthorized } from '../http/errors.ts';
import { solve } from '../challenges/engine.ts';
import type { AuthUser } from './types.ts';
import { verifyToken } from './jwt.ts';
import { tokenOrigin } from './registry.ts';

function bearerToken(req: Request): string | undefined {
  const header = req.get('authorization');
  if (!header) return undefined;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m?.[1];
}

/** Decodes the bearer token if present and valid; null otherwise (including stale tokens). */
export async function userFromRequest(req: Request): Promise<AuthUser | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const cfg = req.app.locals.config as Config;
  const db = req.app.locals.db as pg.Pool;
  const verified = verifyToken(token, cfg.jwtSecret);
  if (!verified) return null;
  const { jti: _jti, iat, ...user } = verified;
  // VULN(jwt-weak-secret): the signature checks out, but every token we issue is
  // recorded (as a sha256 of the exact token) in `issued_tokens`. A validly
  // signed token that isn't byte-identical to one we issued, and was signed after
  // the registry was created, is one the client minted or edited itself — only
  // possible once the weak, guessable HS256 secret has been cracked offline. We
  // mark the challenge solved and then (the actual impact) accept the forged token.
  // Tokens older than the registry (e.g. from before a db:reset) are rejected.
  const origin = await tokenOrigin(db, token, iat);
  if (origin === 'stale') return null;
  if (origin === 'forged') {
    try {
      await solve('jwt-weak-secret', { sub: user.id, role: user.role }, db);
    } catch (err) {
      // Scoreboard bookkeeping must never turn a valid request into a 500.
      console.error('[auth] could not record jwt-weak-secret solve:', (err as Error).message);
    }
  }
  return user;
}

/** Rejects with 401 unless a valid bearer token is sent; sets `req.user`. */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  try {
    const user = await userFromRequest(req);
    if (!user) {
      next(unauthorized('A valid bearer token is required', 'UNAUTHORIZED'));
      return;
    }
    req.user = user;
    next();
  } catch (err) {
    next(err as Error);
  }
};

/** Sets `req.user` when a valid token is sent, but lets anonymous requests through. */
export const optionalAuth: RequestHandler = async (req, _res, next) => {
  try {
    const user = await userFromRequest(req);
    if (user) req.user = user;
    next();
  } catch (err) {
    next(err as Error);
  }
};

/** Use after requireAuth: 403 unless the user is an admin. */
export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (!req.user) {
    next(unauthorized());
    return;
  }
  if (req.user.role !== 'admin') {
    next(forbidden('Admins only', 'FORBIDDEN'));
    return;
  }
  next();
};

/** `req.user` after requireAuth (throws 401 if the middleware was not applied). */
export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
