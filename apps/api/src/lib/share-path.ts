// Share-link targets: the allow-list of in-app pages a short link may point at.
//
// Used twice: when a link is created (POST /api/share) and again right before
// GET /s/:code redirects (defence in depth, in case a row was changed in the
// database). Anything that isn't one of the patterns below is rejected, so the
// redirect can only ever land on a page of this app.
import { MAX_INT4 } from '../http/params.ts';

export const SHARE_PATH_MAX = 200;

/**
 * Every character a valid target can contain. This alone rules out schemes
 * (`:`), backslashes, percent-encoding (`%2F`), dots (`..`), whitespace,
 * control characters, fragments (`#`) and anything non-ASCII.
 */
const ALLOWED_CHARS = /^[A-Za-z0-9/?=&_-]+$/;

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
 * Returns the canonical form of an allowed in-app path, or null if the input is
 * not one. The result always starts with a single `/` followed by a letter, so
 * it can never be read as a scheme-relative (`//host`) or absolute URL.
 */
export function normalizeSharePath(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  if (input.length === 0 || input.length > SHARE_PATH_MAX) return null;
  if (!ALLOWED_CHARS.test(input)) return null;
  if (input[0] !== '/' || input[1] === '/') return null;

  const q = input.indexOf('?');
  let pathname = q === -1 ? input : input.slice(0, q);
  const query = q === -1 ? undefined : input.slice(q + 1);
  if (query !== undefined && query.includes('?')) return null;

  // Tolerate the single trailing slash the router also accepts (`/players/7/`).
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  if (pathname.includes('//')) return null;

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

  return null;
}
