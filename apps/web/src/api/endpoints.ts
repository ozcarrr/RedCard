/**
 * Typed endpoint functions (docs/architecture.md §5), mapped to the shapes the API in
 * apps/api/src/routes actually returns. Responses go through small normalisers so pages
 * only ever see the types from ./types.ts (flat club ids/names, ratings object, etc.) and a
 * missing or mistyped field degrades to a safe default instead of crashing a page.
 */
import { request } from './client.ts';
import type {
  FixturePrediction,
  LeaderboardQuery,
  LeaderboardRow,
  MyPrediction,
  SavedPrediction,
  SeasonClock,
} from './types.ts';
import {
  RATING_KEYS,
  type AuthResponse,
  type BioEditor,
  type Challenge,
  type ChatReply,
  type Club,
  type ClubDetail,
  type DirectorReport,
  type DirectorReview,
  type Fixture,
  type FixtureClub,
  type FixtureQuery,
  type HealthResponse,
  type League,
  type Localized,
  type Manager,
  type ManagerRef,
  type NoteInput,
  type Paginated,
  type Player,
  type PlayerQuery,
  type PlayerSummary,
  type ProfileUpdate,
  type RatingKey,
  type RegisterInput,
  type ScoutHistoryItem,
  type ScoutingNote,
  type ShareLink,
  type Squad,
  type SquadUpdate,
  type ToolCall,
  type TransferListing,
} from './types.ts';

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function obj(v: unknown): Obj {
  return isObj(v) ? v : {};
}
function num(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}
function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = num(v, Number.NaN);
  return Number.isNaN(n) ? null : n;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : fallback;
}
function strOrNull(v: unknown): string | null {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
}
function localized(v: unknown): Localized {
  if (typeof v === 'string') return v;
  if (isObj(v)) return { en: strOrNull(v.en) ?? undefined, es: strOrNull(v.es) ?? undefined };
  return '';
}

/** `{ items: [...] }` lists (the challenge list is a bare array). */
function list(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  const items = obj(v).items;
  return Array.isArray(items) ? items : [];
}

function paginated<T>(raw: unknown, map: (v: unknown) => T, requestedPage = 1): Paginated<T> {
  const o = obj(raw);
  const items = list(raw).map(map);
  return {
    items,
    total: num(o.total, items.length),
    page: num(o.page, requestedPage),
    page_size: num(o.page_size, Math.max(items.length, 20)),
  };
}

// ---- normalisers ----------------------------------------------------------

export function normalizeManager(raw: unknown): Manager {
  const o = obj(raw);
  return {
    id: num(o.id),
    username: str(o.username),
    email: strOrNull(o.email) ?? undefined,
    display_name: strOrNull(o.display_name),
    role: o.role === 'admin' ? 'admin' : 'manager',
    budget: num(o.budget),
    favourite_club_id: numOrNull(o.favourite_club_id),
    locale: str(o.locale, 'en'),
    bio: strOrNull(o.bio),
    created_at: strOrNull(o.created_at) ?? undefined,
  };
}

/** `managerRef()` on the API: `{ id, username, display_name }` or null. */
function normalizeManagerRef(raw: unknown): ManagerRef | null {
  if (!isObj(raw)) return null;
  const username = str(raw.username);
  return { id: num(raw.id), username, display_name: str(raw.display_name, username) || username };
}

function normalizeLeague(raw: unknown): League {
  const o = obj(raw);
  return {
    id: num(o.id),
    slug: str(o.slug),
    name: str(o.name),
    country: str(o.country),
    season: str(o.season),
    source_url: strOrNull(o.source_url),
  };
}

/** Clubs come as `{ ..., league: { id, slug, name }, colors: { primary, secondary }, badge }`. */
function normalizeClub(raw: unknown): Club {
  const o = obj(raw);
  const colors = obj(o.colors);
  return {
    id: num(o.id),
    slug: str(o.slug),
    name: str(o.name),
    short_name: str(o.short_name, str(o.name)),
    league_id: num(obj(o.league).id),
    city: strOrNull(o.city),
    stadium: strOrNull(o.stadium),
    founded: numOrNull(o.founded),
    color_primary: strOrNull(colors.primary),
    color_secondary: strOrNull(colors.secondary),
  };
}

function playerName(o: Obj): string {
  return str(o.display_name) || `${str(o.first_name)} ${str(o.last_name)}`.trim() || `#${str(o.id)}`;
}

/**
 * Player summaries (search, squads, listings, club detail) carry `club: { id, slug, name,
 * short_name }` — except inside a club detail, where the club is implicit. The detail
 * endpoint nests `overall` inside `ratings`.
 */
export function normalizePlayerSummary(raw: unknown): PlayerSummary {
  const o = obj(raw);
  const ratings = obj(o.ratings);
  const club = obj(o.club);
  return {
    id: num(o.id),
    club_id: numOrNull(club.id),
    first_name: str(o.first_name),
    last_name: str(o.last_name),
    display_name: playerName(o),
    position: str(o.position),
    nationality: strOrNull(o.nationality),
    date_of_birth: strOrNull(o.date_of_birth),
    shirt_number: numOrNull(o.shirt_number),
    overall: num(o.overall ?? ratings.overall),
    market_value: num(o.market_value),
    club_name: strOrNull(club.name),
    club_short_name: strOrNull(club.short_name),
  };
}

export function normalizePlayer(raw: unknown): Player {
  const o = obj(raw);
  const ratingsObj = obj(o.ratings);
  const ratings = {} as Record<RatingKey, number | null>;
  for (const k of RATING_KEYS) ratings[k] = numOrNull(ratingsObj[k]);
  const bio = obj(o.bio);
  const editor = normalizeManagerRef(o.bio_updated_by);
  const bioEditor: BioEditor | null = editor
    ? { id: editor.id, username: editor.username, display_name: editor.display_name }
    : null;
  return {
    ...normalizePlayerSummary(o),
    ratings,
    bio: { en: strOrNull(bio.en) ?? undefined, es: strOrNull(bio.es) ?? undefined },
    bio_updated_by: bioEditor,
    bio_updated_at: strOrNull(o.bio_updated_at),
  };
}

function normalizeClubDetail(raw: unknown): ClubDetail {
  const o = obj(raw);
  const club = normalizeClub(o);
  const league = isObj(o.league) ? normalizeLeague(o.league) : null;
  // Club-detail players omit `club`; they all belong to this club.
  const players = list({ items: o.players }).map((p) => ({
    ...normalizePlayerSummary(p),
    club_id: club.id,
    club_name: club.name,
    club_short_name: club.short_name,
  }));
  return { ...club, league, players };
}

/** `{ id, name, formation, is_private, manager, players?, player_count, total_value }`. */
export function normalizeSquad(raw: unknown): Squad {
  const o = obj(raw);
  const manager = normalizeManagerRef(o.manager);
  const players = Array.isArray(o.players) ? o.players.map(normalizePlayerSummary) : null;
  return {
    id: num(o.id),
    manager_id: manager?.id ?? null,
    manager_name: manager?.display_name ?? null,
    name: str(o.name),
    formation: str(o.formation, '4-4-2'),
    is_private: o.is_private === true,
    players,
    player_count: num(o.player_count, players?.length ?? 0),
    total_value: o.total_value === undefined || o.total_value === null ? null : num(o.total_value),
  };
}

/** `{ id, manager, player: { id, display_name }, title, body, visibility, created_at, is_own }`. */
export function normalizeNote(raw: unknown): ScoutingNote {
  const o = obj(raw);
  const manager = normalizeManagerRef(o.manager);
  const player = obj(o.player);
  return {
    id: num(o.id),
    manager_id: manager?.id ?? 0,
    author_name: manager?.display_name ?? null,
    player_id: num(player.id),
    player_name: isObj(o.player) ? playerName(player) : null,
    title: str(o.title),
    body: str(o.body),
    visibility: o.visibility === 'public' ? 'public' : 'private',
    created_at: strOrNull(o.created_at),
    is_own: typeof o.is_own === 'boolean' ? o.is_own : null,
  };
}

/** `{ id, player: {...summary}, seller: ref | null (league market), asking_price, status, ... }`. */
function normalizeListing(raw: unknown): TransferListing {
  const o = obj(raw);
  const seller = normalizeManagerRef(o.seller);
  const player = isObj(o.player) ? normalizePlayerSummary(o.player) : null;
  return {
    id: num(o.id),
    player_id: player?.id ?? 0,
    player,
    seller_manager_id: seller?.id ?? null,
    seller_name: seller?.display_name ?? null,
    asking_price: num(o.asking_price),
    status: str(o.status, 'open'),
    created_at: strOrNull(o.created_at),
  };
}

function normalizeChallenge(raw: unknown): Challenge {
  const o = obj(raw);
  return {
    id: str(o.id),
    title: localized(o.title),
    category: str(o.category),
    owasp: Array.isArray(o.owasp) ? o.owasp.map((v) => str(v)) : [],
    difficulty: Math.min(6, Math.max(1, num(o.difficulty, 1))),
    requires_llm: o.requires_llm === true,
    enabled: o.enabled !== false,
    description: localized(o.description),
    hints: Array.isArray(o.hints) ? o.hints.map(localized) : [],
    solved: o.solved === true,
    solved_at: strOrNull(o.solved_at),
  };
}

function normalizeToolCall(raw: unknown): ToolCall | null {
  if (!isObj(raw)) return null;
  const name = str(raw.name);
  if (!name) return null;
  return { name, args: obj(raw.args) };
}

function toolCalls(raw: unknown): ToolCall[] {
  return Array.isArray(raw) ? raw.flatMap((c) => normalizeToolCall(c) ?? []) : [];
}

function normalizeScoutHistoryItem(raw: unknown): ScoutHistoryItem {
  const o = obj(raw);
  const role = o.role === 'user' || o.role === 'tool' ? o.role : 'assistant';
  return {
    id: num(o.id),
    role,
    content: str(o.content),
    tool_call: normalizeToolCall(o.tool_call),
    created_at: strOrNull(o.created_at),
  };
}

function normalizeDirectorReport(raw: unknown): DirectorReport {
  const o = obj(raw);
  const player = obj(o.player);
  return {
    id: num(o.id),
    player: { id: num(player.id), display_name: playerName(player) },
    requested_by: normalizeManagerRef(o.requested_by),
    report: str(o.report),
    created_at: strOrNull(o.created_at),
  };
}

function normalizeFixtureClub(raw: unknown): FixtureClub {
  const o = obj(raw);
  return { id: num(o.id), slug: str(o.slug), name: str(o.name), short_name: str(o.short_name, str(o.name)) };
}

function normalizeFixture(raw: unknown): Fixture {
  const o = obj(raw);
  return {
    id: num(o.id),
    league_slug: str(obj(o.league).slug),
    matchday: num(o.matchday),
    kickoff: strOrNull(o.kickoff),
    status: str(o.status, 'scheduled'),
    home_club: normalizeFixtureClub(o.home_club),
    away_club: normalizeFixtureClub(o.away_club),
    home_goals: numOrNull(o.home_goals),
    away_goals: numOrNull(o.away_goals),
  };
}

// ---- endpoints ------------------------------------------------------------

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return request<HealthResponse>('/api/health', { signal });
}

async function authResponse(p: Promise<unknown>): Promise<AuthResponse> {
  const raw = obj(await p);
  return { token: str(raw.token), manager: normalizeManager(raw.manager) };
}

export function login(username: string, password: string): Promise<AuthResponse> {
  return authResponse(request('/api/auth/login', { method: 'POST', body: { username, password } }));
}

export function register(input: RegisterInput): Promise<AuthResponse> {
  return authResponse(request('/api/auth/register', { method: 'POST', body: input }));
}

/** Clears the HttpOnly session cookie set at login. */
export async function logout(): Promise<void> {
  await request('/api/auth/logout', { method: 'POST' });
}

export async function getMe(signal?: AbortSignal): Promise<Manager> {
  return normalizeManager(await request('/api/me', { signal }));
}

export async function updateMe(update: ProfileUpdate): Promise<Manager> {
  return normalizeManager(await request('/api/me', { method: 'PATCH', body: update }));
}

export async function getLeagues(signal?: AbortSignal): Promise<League[]> {
  return list(await request('/api/leagues', { signal })).map(normalizeLeague);
}

export async function getClubs(league?: string, signal?: AbortSignal): Promise<Club[]> {
  return list(await request('/api/clubs', { query: { league }, signal })).map(normalizeClub);
}

export async function getClub(id: number | string, signal?: AbortSignal): Promise<ClubDetail> {
  return normalizeClubDetail(await request(`/api/clubs/${encodeURIComponent(String(id))}`, { signal }));
}

export function clubBadgeUrl(id: number): string {
  return `/api/clubs/${id}/badge`;
}

export async function getPlayers(query: PlayerQuery, signal?: AbortSignal): Promise<Paginated<PlayerSummary>> {
  const raw = await request('/api/players', { query: { ...query }, signal });
  return paginated(raw, normalizePlayerSummary, query.page ?? 1);
}

export async function getPlayer(id: number | string, signal?: AbortSignal): Promise<Player> {
  return normalizePlayer(await request(`/api/players/${encodeURIComponent(String(id))}`, { signal }));
}

export async function updatePlayerBio(id: number, bio: { en?: string; es?: string }): Promise<Player> {
  return normalizePlayer(await request(`/api/players/${id}/bio`, { method: 'PUT', body: { bio } }));
}

export async function getMySquad(signal?: AbortSignal): Promise<Squad> {
  return normalizeSquad(await request('/api/squads', { signal }));
}

export async function getPublicSquads(signal?: AbortSignal): Promise<Squad[]> {
  return list(await request('/api/squads/public', { signal })).map(normalizeSquad);
}

export async function getSquad(id: number, signal?: AbortSignal): Promise<Squad> {
  return normalizeSquad(await request(`/api/squads/${id}`, { signal }));
}

/** Renames / re-forms / changes privacy and releases players (ids must be a subset of the squad). */
export async function updateSquad(id: number, update: SquadUpdate): Promise<Squad> {
  return normalizeSquad(await request(`/api/squads/${id}`, { method: 'PUT', body: update }));
}

export async function getNotes(signal?: AbortSignal): Promise<ScoutingNote[]> {
  return list(await request('/api/scouting-notes', { signal })).map(normalizeNote);
}

export async function getNote(id: number | string, signal?: AbortSignal): Promise<ScoutingNote> {
  return normalizeNote(await request(`/api/scouting-notes/${encodeURIComponent(String(id))}`, { signal }));
}

export async function createNote(input: NoteInput): Promise<ScoutingNote> {
  return normalizeNote(await request('/api/scouting-notes', { method: 'POST', body: input }));
}

export async function updateNote(id: number, input: Partial<NoteInput>): Promise<ScoutingNote> {
  return normalizeNote(await request(`/api/scouting-notes/${id}`, { method: 'PATCH', body: input }));
}

export async function deleteNote(id: number): Promise<void> {
  await request(`/api/scouting-notes/${id}`, { method: 'DELETE' });
}

export async function getTransfers(signal?: AbortSignal): Promise<TransferListing[]> {
  return list(await request('/api/transfers', { query: { status: 'open' }, signal })).map(normalizeListing);
}

export async function createListing(player_id: number, asking_price: number): Promise<TransferListing> {
  return normalizeListing(await request('/api/transfers', { method: 'POST', body: { player_id, asking_price } }));
}

/** Returns the buyer's new budget. */
export async function buyListing(id: number): Promise<{ listing: TransferListing; budget: number | null }> {
  const raw = obj(await request(`/api/transfers/${id}/buy`, { method: 'POST' }));
  return { listing: normalizeListing(raw.listing), budget: numOrNull(raw.budget) };
}

/** Withdraws one of your own open listings. */
export async function withdrawListing(id: number): Promise<TransferListing> {
  return normalizeListing(await request(`/api/transfers/${id}`, { method: 'DELETE' }));
}

export async function getFixtures(query: FixtureQuery, signal?: AbortSignal): Promise<Paginated<Fixture>> {
  const raw = await request('/api/fixtures', { query: { ...query }, signal });
  return paginated(raw, normalizeFixture, query.page ?? 1);
}

// ---- predictions & leaderboard (v0.3 "Matchday") -------------------------

export async function getSeason(signal?: AbortSignal): Promise<SeasonClock> {
  const o = obj(await request('/api/season', { signal }));
  return { season_now: str(o.season_now), anchor: str(o.anchor) };
}

function normalizeMyPrediction(raw: unknown): MyPrediction {
  const o = obj(raw);
  return {
    id: num(o.id),
    fixture: { ...normalizeFixture(o.fixture), locked: obj(o.fixture).locked === true },
    home_goals: num(o.home_goals),
    away_goals: num(o.away_goals),
    points: numOrNull(o.points),
    updated_at: strOrNull(o.updated_at),
  };
}

export async function getMyPredictions(
  query: { league?: string; matchday?: number },
  signal?: AbortSignal,
): Promise<MyPrediction[]> {
  return list(await request('/api/predictions/me', { query: { ...query }, signal })).map(normalizeMyPrediction);
}

/** `submitted_at` (season time) lets a prediction made in time count when a slow connection delivers it late. */
export async function savePrediction(
  fixtureId: number,
  home_goals: number,
  away_goals: number,
  submitted_at?: string,
): Promise<SavedPrediction> {
  const body = { home_goals, away_goals, submitted_at };
  const o = obj(await request(`/api/predictions/${fixtureId}`, { method: 'PUT', body }));
  return {
    id: num(o.id),
    fixture_id: num(o.fixture_id, fixtureId),
    home_goals: num(o.home_goals),
    away_goals: num(o.away_goals),
    points: numOrNull(o.points),
  };
}

export async function deletePrediction(fixtureId: number): Promise<void> {
  await request(`/api/predictions/${fixtureId}`, { method: 'DELETE' });
}

/** Everyone's predictions for a fixture; the API answers 403 PREDICTIONS_HIDDEN before kickoff. */
export async function getFixturePredictions(fixtureId: number, signal?: AbortSignal): Promise<FixturePrediction[]> {
  return list(await request(`/api/fixtures/${fixtureId}/predictions`, { signal })).map((raw) => {
    const o = obj(raw);
    return {
      id: num(o.id),
      manager: normalizeManagerRef(o.manager),
      home_goals: num(o.home_goals),
      away_goals: num(o.away_goals),
      points: numOrNull(o.points),
    };
  });
}

function normalizeLeaderboardRow(raw: unknown): LeaderboardRow {
  const o = obj(raw);
  const username = str(o.username);
  return {
    rank: num(o.rank),
    manager_id: num(o.manager_id),
    username,
    display_name: str(o.display_name, username) || username,
    points: num(o.points),
    exact: num(o.exact),
    played: num(o.played),
  };
}

export async function getLeaderboard(query: LeaderboardQuery, signal?: AbortSignal): Promise<Paginated<LeaderboardRow>> {
  const scope = query.league ? 'league' : 'overall';
  const raw = await request('/api/leaderboard', { query: { scope, ...query }, signal });
  return paginated(raw, normalizeLeaderboardRow, query.page ?? 1);
}

export async function getChallenges(signal?: AbortSignal): Promise<Challenge[]> {
  return list(await request('/api/challenges', { signal })).map(normalizeChallenge);
}

export const SCOUT_MESSAGE_MAX = 1000;

export async function scoutChat(message: string, locale?: 'en' | 'es'): Promise<ChatReply> {
  const raw = obj(await request('/api/scout/chat', { method: 'POST', body: { message, locale } }));
  return { reply: str(raw.reply), tool_calls: toolCalls(raw.tool_calls) };
}

export async function getScoutHistory(signal?: AbortSignal): Promise<ScoutHistoryItem[]> {
  return list(await request('/api/scout/history', { signal })).map(normalizeScoutHistoryItem);
}

export async function clearScoutHistory(): Promise<void> {
  await request('/api/scout/history', { method: 'DELETE' });
}

export async function requestDirectorReview(player_id: number): Promise<DirectorReview> {
  const raw = obj(await request('/api/director/review', { method: 'POST', body: { player_id } }));
  return {
    report: isObj(raw.report) ? normalizeDirectorReport(raw.report) : null,
    tool_calls: toolCalls(raw.tool_calls),
  };
}

export async function getDirectorReports(
  query: { player_id?: number; page?: number; page_size?: number },
  signal?: AbortSignal,
): Promise<Paginated<DirectorReport>> {
  const raw = await request('/api/director/reports', { query: { ...query }, signal });
  return paginated(raw, normalizeDirectorReport, query.page ?? 1);
}

// ---- share links (v0.3) ---------------------------------------------------

function normalizeShareLink(raw: unknown): ShareLink {
  const o = obj(raw);
  return {
    code: str(o.code),
    path: str(o.path),
    hits: num(o.hits),
    created_at: strOrNull(o.created_at),
    reused: o.reused === true,
  };
}

/** Creates (or reuses) a short link to an in-app page; `path` is `location.pathname + search`. */
export async function createShareLink(path: string): Promise<ShareLink> {
  return normalizeShareLink(await request('/api/share', { method: 'POST', body: { path } }));
}

export async function getMyShareLinks(
  query: { page?: number; page_size?: number } = {},
  signal?: AbortSignal,
): Promise<Paginated<ShareLink>> {
  const raw = await request('/api/share/mine', { query: { ...query }, signal });
  return paginated(raw, normalizeShareLink, query.page ?? 1);
}

/** The full URL of a share link on this origin. */
export function shareLinkUrl(code: string): string {
  return `${window.location.origin}/s/${encodeURIComponent(code)}`;
}
