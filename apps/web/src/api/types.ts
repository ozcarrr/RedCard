/** Resource types written from docs/architecture.md §3/§5 (API contract v0.1). */

export type Lang = 'en' | 'es';
/** Text the API may return either already localised or as `{ en, es }`. */
export type Localized = string | Partial<Record<Lang, string>>;

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface HealthResponse {
  status: 'ok';
  name: string;
  llm: { provider: string; enabled: boolean };
  db: 'up' | 'down';
}

export type Role = 'manager' | 'admin';

export interface Manager {
  id: number;
  username: string;
  email?: string;
  display_name: string | null;
  role: Role;
  /** BIGINT in the DB; normalised to a number. */
  budget: number;
  favourite_club_id: number | null;
  locale: string;
  bio: string | null;
  created_at?: string;
}

export interface AuthResponse {
  token: string;
  manager: Manager;
}

export interface RegisterInput {
  username: string;
  email: string;
  password: string;
  locale: Lang;
}

export interface ProfileUpdate {
  display_name?: string | null;
  bio?: string | null;
  locale?: Lang;
  favourite_club_id?: number | null;
}

export interface League {
  id: number;
  slug: string;
  name: string;
  country: string;
  season: string;
  source_url?: string | null;
}

export interface Club {
  id: number;
  slug: string;
  name: string;
  short_name: string;
  league_id: number;
  city: string | null;
  stadium: string | null;
  founded: number | null;
  color_primary: string | null;
  color_secondary: string | null;
}

export type Position = 'GK' | 'DF' | 'MF' | 'FW';
export const POSITIONS: readonly Position[] = ['GK', 'DF', 'MF', 'FW'];

export interface PlayerSummary {
  id: number;
  club_id: number | null;
  first_name: string;
  last_name: string;
  display_name: string;
  position: Position | string;
  nationality: string | null;
  date_of_birth: string | null;
  shirt_number: number | null;
  overall: number;
  market_value: number;
  /** Denormalised club names, when the API includes them. */
  club_name: string | null;
  club_short_name: string | null;
}

export const RATING_KEYS = ['pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical'] as const;
export type RatingKey = (typeof RATING_KEYS)[number];

export interface BioEditor {
  id: number | null;
  username: string | null;
  display_name: string | null;
}

export interface Player extends PlayerSummary {
  ratings: Record<RatingKey, number | null>;
  bio: Partial<Record<Lang, string>>;
  bio_updated_by: BioEditor | null;
  bio_updated_at: string | null;
}

export interface ClubDetail extends Club {
  league: League | null;
  players: PlayerSummary[];
}

export interface PlayerQuery {
  q?: string;
  position?: string;
  club_id?: number | string;
  sort?: 'overall' | 'market_value' | 'name';
  order?: 'asc' | 'desc';
  page?: number;
}

export interface Squad {
  id: number;
  manager_id: number | null;
  manager_name: string | null;
  name: string;
  formation: string;
  is_private: boolean;
  /** Embedded by GET /api/squads and /api/squads/:id; null in the public list. */
  players: PlayerSummary[] | null;
  player_count: number;
  total_value: number | null;
}

/**
 * PUT /api/squads/:id. Every field is optional. `player_ids` must be a subset of the
 * current squad (it can only release players); new players come from the transfer market.
 */
export interface SquadUpdate {
  name?: string;
  formation?: string;
  is_private?: boolean;
  player_ids?: number[];
}

export type Visibility = 'private' | 'public';

export interface ScoutingNote {
  id: number;
  manager_id: number;
  author_name: string | null;
  player_id: number;
  player_name: string | null;
  title: string;
  body: string;
  visibility: Visibility;
  created_at: string | null;
  /** Server-computed ownership flag, when provided. */
  is_own: boolean | null;
}

export interface NoteInput {
  player_id: number;
  title: string;
  body: string;
  visibility: Visibility;
}

export type ListingStatus = 'open' | 'sold' | 'withdrawn';

export interface TransferListing {
  id: number;
  player_id: number;
  player: PlayerSummary | null;
  seller_manager_id: number | null;
  seller_name: string | null;
  asking_price: number;
  status: ListingStatus | string;
  created_at: string | null;
}

export interface Challenge {
  id: string;
  title: Localized;
  category: string;
  owasp: string[];
  difficulty: number;
  requires_llm: boolean;
  enabled: boolean;
  description: Localized;
  hints: Localized[];
  solved: boolean;
  solved_at: string | null;
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ChatReply {
  reply: string;
  tool_calls: ToolCall[];
}

export interface ScoutHistoryItem {
  id: number;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_call: ToolCall | null;
  created_at: string | null;
}

export interface ManagerRef {
  id: number;
  username: string;
  display_name: string;
}

export interface DirectorReport {
  id: number;
  player: { id: number; display_name: string };
  requested_by: ManagerRef | null;
  report: string;
  created_at: string | null;
}

export interface DirectorReview {
  /** The published report, or null when the bot finished without one. */
  report: DirectorReport | null;
  tool_calls: ToolCall[];
}

export type FixtureStatus = 'scheduled' | 'finished';

export interface FixtureClub {
  id: number;
  slug: string;
  name: string;
  short_name: string;
}

export interface Fixture {
  id: number;
  league_slug: string;
  matchday: number;
  kickoff: string | null;
  status: FixtureStatus | string;
  home_club: FixtureClub;
  away_club: FixtureClub;
  home_goals: number | null;
  away_goals: number | null;
}

export interface FixtureQuery {
  league?: string;
  matchday?: number;
  club_id?: number;
  status?: FixtureStatus;
  page?: number;
  page_size?: number;
}

/** GET /api/season: the season clock (the seed season replayed from the install date). */
export interface SeasonClock {
  season_now: string;
  anchor: string;
}

/** One of your own predictions (GET /api/predictions/me). `points` is null until the fixture is finished. */
export interface MyPrediction {
  id: number;
  fixture: Fixture & { locked: boolean };
  home_goals: number;
  away_goals: number;
  points: number | null;
  updated_at: string | null;
}

export interface SavedPrediction {
  id: number;
  fixture_id: number;
  home_goals: number;
  away_goals: number;
  points: number | null;
}

/** Another manager's prediction, revealed at kickoff (GET /api/fixtures/:id/predictions). */
export interface FixturePrediction {
  id: number;
  manager: ManagerRef | null;
  home_goals: number;
  away_goals: number;
  points: number | null;
}

export type LeaderboardSort = 'points' | 'exact' | 'played';

export interface LeaderboardQuery {
  league?: string;
  matchday?: number;
  sort?: LeaderboardSort;
  page?: number;
  page_size?: number;
}

export interface LeaderboardRow {
  rank: number;
  manager_id: number;
  username: string;
  display_name: string;
  points: number;
  exact: number;
  played: number;
}

/** A short link `/s/<code>` to an in-app page (POST /api/share, GET /api/share/mine). */
export interface ShareLink {
  code: string;
  path: string;
  hits: number;
  created_at: string | null;
  /** True when POST /api/share returned the link you already had for this page. */
  reused?: boolean;
}
