// requireAuth / requireAdmin. The JWT secret comes from the app's config, which
// createApp() stores in `app.locals.config`, so tests can inject their own.
import type { Request, RequestHandler } from 'express';
import type { Config } from '../config.ts';
import { forbidden, unauthorized } from '../http/errors.ts';
import type { AuthUser } from './types.ts';
import { verifyToken } from './jwt.ts';

function bearerToken(req: Request): string | undefined {
  const header = req.get('authorization');
  if (!header) return undefined;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m?.[1];
}

/** Decodes the bearer token if present and valid; never rejects. */
export function userFromRequest(req: Request): AuthUser | null {
  const token = bearerToken(req);
  if (!token) return null;
  const cfg = req.app.locals.config as Config;
  return verifyToken(token, cfg.jwtSecret);
}

/** Rejects with 401 unless a valid bearer token is sent; sets `req.user`. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  const user = userFromRequest(req);
  if (!user) {
    next(unauthorized('A valid bearer token is required', 'UNAUTHORIZED'));
    return;
  }
  req.user = user;
  next();
};

/** Sets `req.user` when a valid token is sent, but lets anonymous requests through. */
export const optionalAuth: RequestHandler = (req, _res, next) => {
  const user = userFromRequest(req);
  if (user) req.user = user;
  next();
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
