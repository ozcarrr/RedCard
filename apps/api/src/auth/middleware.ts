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
import { sessionCookie } from './session-cookie.ts';

function bearerToken(req: Request): string | undefined {
  const header = req.get('authorization');
  if (!header) return undefined;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m?.[1];
}

/** Decodes the bearer token if present and valid; null otherwise (including stale tokens). */
export async function userFromRequest(req: Request): Promise<AuthUser | null> {
  const token = bearerToken(req);
  return token ? userFromToken(req, token) : null;
}

/** The manager a session token names, or null if it is invalid, expired or stale. */
async function userFromToken(req: Request, token: string): Promise<AuthUser | null> {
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

const cookieRequests = new WeakSet<Request>();

/** True when requireAuthOrSessionCookie authenticated this request by its cookie. */
export function authenticatedByCookie(req: Request): boolean {
  return cookieRequests.has(req);
}

/**
 * Like requireAuth, but a request with no Authorization header at all may use the
 * session cookie instead (auth/session-cookie.ts). A bad header is still a 401: it
 * never falls back to the cookie. Only for routes that must work without the SPA.
 */
export const requireAuthOrSessionCookie: RequestHandler = async (req, res, next) => {
  const token = req.get('authorization') === undefined ? sessionCookie(req) : undefined;
  if (!token) {
    await requireAuth(req, res, next);
    return;
  }
  try {
    const user = await userFromToken(req, token);
    if (!user) {
      next(unauthorized('Your session has expired. Log in again.', 'UNAUTHORIZED'));
      return;
    }
    req.user = user;
    cookieRequests.add(req);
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
