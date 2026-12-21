// Row → JSON mappers shared by the routers. Keeping the column lists here makes
// sure secrets such as `password_hash` are never selected by accident.

/** Columns of `managers` that the owner may see (everything except password_hash). */
export const MANAGER_COLUMNS =
  'id, username, email, display_name, role, budget, favourite_club_id, locale, bio, created_at';

export interface ManagerRow {
  id: number;
  username: string;
  email: string;
  display_name: string;
  role: 'manager' | 'admin';
  budget: number;
  favourite_club_id: number | null;
  locale: 'en' | 'es';
  bio: string | null;
  created_at: Date;
}

/** The logged-in manager's own profile (GET /api/me, login, register). */
export function managerSelf(row: ManagerRow) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    display_name: row.display_name,
    role: row.role,
    budget: row.budget,
    favourite_club_id: row.favourite_club_id,
    locale: row.locale,
    bio: row.bio,
    created_at: row.created_at,
  };
}

/** Public reference to another manager: never email, budget or role. */
export function managerRef(id: number | null, username: string | null, displayName: string | null) {
  if (id === null || username === null) return null;
  return { id, username, display_name: displayName ?? username };
}

export function clubRef(row: { club_id: number; club_slug: string; club_name: string; club_short_name: string }) {
  return { id: row.club_id, slug: row.club_slug, name: row.club_name, short_name: row.club_short_name };
}

export const badgeUrl = (clubId: number) => `/api/clubs/${clubId}/badge`;

/** Player summary columns (with club), used by search, squads, clubs and listings. Alias `p` / `c`. */
export const PLAYER_SUMMARY_COLUMNS = `p.id, p.display_name, p.first_name, p.last_name, p.position, p.nationality,
  p.date_of_birth, p.shirt_number, p.overall, p.market_value,
  c.id AS club_id, c.slug AS club_slug, c.name AS club_name, c.short_name AS club_short_name`;

export interface PlayerSummaryRow {
  id: number;
  display_name: string;
  first_name: string;
  last_name: string;
  position: string;
  nationality: string;
  date_of_birth: string;
  shirt_number: number | null;
  overall: number;
  market_value: number;
  club_id: number;
  club_slug: string;
  club_name: string;
  club_short_name: string;
}

export function playerSummary(row: PlayerSummaryRow) {
  return {
    id: row.id,
    display_name: row.display_name,
    first_name: row.first_name,
    last_name: row.last_name,
    position: row.position,
    nationality: row.nationality,
    date_of_birth: row.date_of_birth,
    shirt_number: row.shirt_number,
    overall: row.overall,
    market_value: row.market_value,
    club: clubRef(row),
  };
}
