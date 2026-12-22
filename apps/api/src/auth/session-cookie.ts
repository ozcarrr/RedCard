// Session cookie, set at login and registration next to the JSON token.
//
// The SPA sends `Authorization: Bearer`. The cookie holds the same JWT so that an
// offer can also be accepted by a plain form post, without JavaScript. It is read
// by requireAuthOrSessionCookie only (POST /api/offers/:id/accept); every other
// route ignores it.
import type { Request, Response } from 'express';
import type { Config } from '../config.ts';

export const SESSION_COOKIE = 'redcard_session';
/** The browser only sends the cookie to the offers API. */
export const SESSION_COOKIE_PATH = '/api/offers';
/** Same lifetime as the token inside (jwt.ts TOKEN_TTL). */
const SESSION_COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// SameSite=Lax is set explicitly: without it Chromium applies "Lax+POST", which behaves
// differently in the first two minutes. No `Secure`: the app runs on http://127.0.0.1.
const COOKIE_OPTIONS = { httpOnly: true, sameSite: 'lax', path: SESSION_COOKIE_PATH } as const;

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...COOKIE_OPTIONS, maxAge: SESSION_COOKIE_MAX_AGE_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, COOKIE_OPTIONS);
}

/** The session cookie's value, if sent. A JWT needs no decoding: it is base64url and dots. */
export function sessionCookie(req: Request): string | undefined {
  for (const part of (req.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === SESSION_COOKIE) return part.slice(eq + 1).trim() || undefined;
  }
  return undefined;
}

/** Where `npm run dev` serves the SPA (apps/web/vite.config.ts). */
const DEV_WEB_HOSTS = new Set(['127.0.0.1:5173', 'localhost:5173']);

/**
 * Challenge detection only (`csrf-accept-offer`), never a protection: was this
 * request sent by a page of another origin?
 *
 * The app's own origin is the Host the browser used; the Vite proxy passes it on
 * unchanged. In development the SPA's own origin also counts when it calls the API
 * port directly. `Origin: null` is foreign, unless the browser says the page was
 * ours (a no-referrer form on our own page sends `null` too).
 */
export function isForeignOrigin(req: Request, cfg: Pick<Config, 'isProduction'>): boolean {
  const origin = req.get('origin');
  if (!origin || req.get('sec-fetch-site') === 'same-origin') return false;
  if (!URL.canParse(origin)) return true; // "null"
  const from = new URL(origin).host;
  if (from === (req.get('host') ?? '').toLowerCase()) return false;
  return cfg.isProduction || !DEV_WEB_HOSTS.has(from);
}
