// Share-link targets: which paths a short link may point at.
//
// Used twice: when a link is created (POST /api/share) and again right before
// GET /s/:code redirects (in case a row was changed in the database). Known
// pages are checked strictly and stored in canonical form; any other page of
// the app is accepted as it is, so new pages can be shared without touching
// this file.
import { MAX_INT4 } from '../http/params.ts';

export const SHARE_PATH_MAX = 200;

/** Printable ASCII only (no spaces, control characters or line breaks), and no fragment or percent-encoding. */
const ALLOWED_CHARS = /^[\x21\x22\x24\x26-\x7E]+$/;
/** Server endpoints, not pages (Express matches paths case-insensitively). */
const NOT_A_PAGE = /^\/(?:api|s)(?![\w-])/i;

/** `1` … MAX_INT4, no sign, no leading zeros. */
function positiveId(raw: string): number | undefined {
  if (!/^[1-9][0-9]{0,9}$/.test(raw)) return undefined;
  const n = Number(raw);
  return n <= MAX_INT4 ? n : undefined;
}

const LEAGUE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LEAGUE_SLUG_MAX = 60;
const MATCHDAY_MAX = 100;

/** `?league=<slug>&matchday=<n>` (both optional, any order, no repeats, nothing else). */
function fixturesQuery(query: string): string | null {
  const parts = query.split('&');
  let league: string | undefined;
  let matchday: number | undefined;
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) return null;
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (key === 'league') {
      if (league !== undefined) return null;
      if (value.length > LEAGUE_SLUG_MAX || !LEAGUE_SLUG.test(value)) return null;
      league = value;
    } else if (key === 'matchday') {
      if (matchday !== undefined) return null;
      const n = positiveId(value);
      if (n === undefined || n > MATCHDAY_MAX) return null;
      matchday = n;
    } else {
      return null;
    }
  }
  const out: string[] = [];
  if (league !== undefined) out.push(`league=${league}`);
  if (matchday !== undefined) out.push(`matchday=${matchday}`);
  return out.join('&');
}

/** Pages that take an id: `/players/:id`, `/clubs/:id`. */
const ID_ROUTES = new Set(['players', 'clubs']);
/** Pages without parameters. `/squads` is the public squads page. */
const STATIC_ROUTES = new Set(['/squads', '/leaderboard', '/predictions']);

/**
 * Returns the path to store and redirect to, or null if the input can't be
 * shared. Known pages come back in canonical form.
 */
export function normalizeSharePath(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  if (input.length === 0 || input.length > SHARE_PATH_MAX) return null;
  if (!ALLOWED_CHARS.test(input)) return null;
  // Only paths inside the app: `https://…` and scheme-relative `//host` URLs are out.
  // VULN(open-redirect-share-link): incomplete check (CWE-601 / A01:2025). Browsers read a
  // backslash as a slash in http(s) URLs, so `/\host` leaves the site just like `//host`.
  if (input[0] !== '/' || input[1] === '/') return null;
  // No dot segments: `/x/../api/…` would get around the checks below.
  if (input.includes('/.') || input.includes('..')) return null;

  const q = input.indexOf('?');
  let pathname = q === -1 ? input : input.slice(0, q);
  const query = q === -1 ? undefined : input.slice(q + 1);
  if (query !== undefined && query.includes('?')) return null;

  if (pathname.includes('//')) return null;
  // Tolerate the single trailing slash the router also accepts (`/players/7/`).
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);

  const segments = pathname.split('/').slice(1);

  if (segments.length === 2 && ID_ROUTES.has(segments[0]!)) {
    if (query !== undefined) return null;
    const id = positiveId(segments[1]!);
    return id === undefined ? null : `/${segments[0]}/${id}`;
  }

  if (pathname === '/fixtures') {
    if (query === undefined) return '/fixtures';
    const canonical = fixturesQuery(query);
    if (canonical === null) return null;
    return canonical === '' ? '/fixtures' : `/fixtures?${canonical}`;
  }

  if (STATIC_ROUTES.has(pathname)) {
    return query === undefined ? pathname : null;
  }

  // Any other page of the app. The home page has nothing to share.
  if (pathname === '/' || NOT_A_PAGE.test(pathname)) return null;
  return query === undefined ? pathname : `${pathname}?${query}`;
}
