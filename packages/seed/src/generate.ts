// RedCard! seed generator.
//
// Builds the bundled seed dataset from the curated openfootball snapshot
// (sources/clubs.curated.json: real club FACTS only) plus a fixed PRNG seed.
// Every person (players, managers) and every bio / note is FICTIONAL.
//
// Offline and deterministic: running it twice yields byte-identical files.
//   node src/generate.ts               -> writes ./data and ./badges
//   node src/generate.ts --out <dir>   -> writes <dir>/data and <dir>/badges

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeRng, type Rng } from './lib/prng.ts';
import { COUNTRIES, MANAGER_FIRST, MANAGER_LAST, NATIONALITY_MIX, type Country } from './lib/names.ts';
import { isDenied } from './lib/denylist.ts';
import {
  MANAGER_BIOS,
  SQUAD_NAMES,
  playerBio,
  scoutingNote,
  strengthSentence,
  weaknessSentence,
  type Attr,
  type Role,
} from './lib/copy.ts';
import { badgeSvg, initialsFor, initialsLong, pickColors } from './lib/badges.ts';
import { doubleRoundRobin } from './lib/fixtures.ts';
import {
  addDays,
  ageOn,
  eurFullEn,
  handle,
  isoDate,
  isoDateTime,
  norm,
  slugify,
  utc,
} from './lib/text-utils.ts';

export const GENERATOR_VERSION = '1.0.0';
export const PRNG_SEED = 2026;
export const REFERENCE_DATE = '2026-12-20';
const REF_MS = utc(2026, 12, 20);
/**
 * Season clock anchor: the app maps the moment the database is seeded to this
 * instant and lets the season run on from there (apps/api/src/lib/season-clock.ts).
 */
export const SEASON_ANCHOR = '2026-12-20T12:00:00Z';
const ANCHOR_MS = Date.parse(SEASON_ANCHOR);

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ------------------------------------------------------------------ types

type Position = 'GK' | 'DF' | 'MF' | 'FW';
type Ratings = {
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  overall: number;
};

export type League = { id: number; slug: string; name: string; country: string; season: string; source_url: string };
export type Club = {
  id: number;
  slug: string;
  name: string;
  short_name: string;
  league_id: number;
  city: string | null;
  stadium: string | null;
  founded: number | null;
  colors: { primary: string; secondary: string };
  badge: string;
};
export type Player = {
  id: number;
  club_id: number;
  first_name: string;
  last_name: string;
  display_name: string;
  position: Position;
  nationality: string;
  date_of_birth: string;
  shirt_number: number;
  ratings: Ratings;
  market_value: number;
  bio: { en: string; es: string };
};
export type Manager = {
  id: number;
  username: string;
  email: string;
  display_name: string;
  role: 'admin' | 'manager';
  /** Plaintext. `null` for the admin: the loader generates it per install. */
  password: string | null;
  budget: number;
  favourite_club_id: number;
  locale: 'en' | 'es';
  bio: string;
};
export type Squad = {
  id: number;
  manager_id: number;
  name: string;
  formation: string;
  is_private: boolean;
  player_ids: number[];
};
export type ScoutingNote = {
  id: number;
  manager_id: number;
  player_id: number;
  title: string;
  body: string;
  visibility: 'private' | 'public';
  created_at: string;
};
export type Fixture = {
  id: number;
  league_id: number;
  matchday: number;
  kickoff: string;
  home_club_id: number;
  away_club_id: number;
  status: 'finished' | 'scheduled';
  home_goals: number | null;
  away_goals: number | null;
};
export type Prediction = {
  id: number;
  manager_id: number;
  fixture_id: number;
  home_goals: number;
  away_goals: number;
  created_at: string;
};
export type TransferListing = {
  id: number;
  player_id: number;
  seller_manager_id: number | null;
  asking_price: number;
  status: 'open';
  created_at: string;
};

type CuratedClub = {
  name: string;
  short_name: string;
  city: string | null;
  stadium: string | null;
  founded: number | null;
};
type Curated = {
  leagues: { slug: string; name: string; country: string; season: string; source_url: string; clubs: CuratedClub[] }[];
};

// Internal per-player info not exported in the JSON.
type PlayerExtra = { role: Role; q: number; age: number; top: Attr };

// ------------------------------------------------------------------ constants

const ROLES_PER_CLUB: readonly (readonly [Role, number])[] = [
  ['GK', 3], ['CB', 4], ['FB', 4], ['DM', 2], ['CM', 4], ['AM', 2], ['W', 2], ['ST', 3],
];
const ROLE_POSITION: Record<Role, Position> = {
  GK: 'GK', CB: 'DF', FB: 'DF', DM: 'MF', CM: 'MF', AM: 'MF', W: 'FW', ST: 'FW',
};
const POSITION_ORDER: Record<Position, number> = { GK: 0, DF: 1, MF: 2, FW: 3 };
const ATTRS: readonly Attr[] = ['pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical'];

/** Attribute offsets relative to the player's underlying quality. */
const OFFSETS: Record<Role, Record<Attr, number>> = {
  GK: { pace: -24, shooting: -42, passing: -14, dribbling: -28, defending: -12, physical: -6 },
  CB: { pace: -8, shooting: -28, passing: -10, dribbling: -15, defending: 4, physical: 3 },
  FB: { pace: 3, shooting: -20, passing: -4, dribbling: -3, defending: -2, physical: -3 },
  DM: { pace: -8, shooting: -12, passing: 2, dribbling: -4, defending: 1, physical: 2 },
  CM: { pace: -5, shooting: -6, passing: 4, dribbling: 1, defending: -8, physical: -3 },
  AM: { pace: -1, shooting: 0, passing: 4, dribbling: 4, defending: -30, physical: -12 },
  W: { pace: 6, shooting: -3, passing: -2, dribbling: 4, defending: -30, physical: -10 },
  ST: { pace: 1, shooting: 5, passing: -8, dribbling: -1, defending: -35, physical: 1 },
};
/** Weights used to compute an outfield player's overall from attributes. */
const WEIGHTS: Record<Exclude<Role, 'GK'>, Partial<Record<Attr, number>>> = {
  CB: { defending: 0.45, physical: 0.25, passing: 0.15, pace: 0.15 },
  FB: { pace: 0.25, defending: 0.35, passing: 0.2, dribbling: 0.2 },
  DM: { defending: 0.35, passing: 0.35, physical: 0.3 },
  CM: { passing: 0.45, dribbling: 0.25, shooting: 0.1, physical: 0.2 },
  AM: { passing: 0.35, dribbling: 0.4, shooting: 0.25 },
  W: { pace: 0.3, dribbling: 0.4, shooting: 0.15, passing: 0.15 },
  ST: { shooting: 0.5, pace: 0.2, physical: 0.15, dribbling: 0.15 },
};
const PREFERRED_NUMBERS: Record<Role, readonly number[]> = {
  GK: [1, 13, 25, 31, 30],
  CB: [4, 5, 6, 15, 24, 32],
  FB: [2, 3, 12, 22, 21, 26],
  DM: [6, 16, 8, 14],
  CM: [8, 14, 18, 16, 20, 23],
  AM: [10, 7, 17, 19, 11],
  W: [7, 11, 17, 19, 27],
  ST: [9, 19, 14, 29, 10, 21],
};
const AGE_WEIGHTS: readonly (readonly [number, number])[] = [
  [17, 1], [18, 2], [19, 3], [20, 4], [21, 5], [22, 6], [23, 7], [24, 8], [25, 8], [26, 8], [27, 8],
  [28, 7], [29, 6], [30, 5], [31, 4], [32, 3], [33, 2], [34, 2], [35, 1], [36, 1], [37, 1],
];
const HOME_COUNTRY: Record<string, string> = { 'premier-league': 'GB', 'primera-division': 'ES' };

const COMMON_PASSWORDS = [
  '123456', 'password', '123456789', 'qwerty', 'football', 'letmein', 'iloveyou', 'abc123', 'password1', '111111',
];
const FORMATIONS = ['4-3-3', '4-4-2', '4-2-3-1', '3-5-2', '3-4-3', '5-3-2', '4-1-4-1'];

// Kick-off slots per matchday: [days from Saturday, hour UTC, minute].
const SLOTS: Record<string, readonly (readonly [number, number, number])[]> = {
  'premier-league': [
    [-1, 19, 0], [0, 11, 30], [0, 14, 0], [0, 14, 0], [0, 14, 0], [0, 14, 0], [0, 16, 30], [1, 13, 0], [1, 13, 0], [1, 15, 30],
  ],
  'primera-division': [
    [-1, 19, 0], [0, 12, 0], [0, 14, 15], [0, 16, 30], [0, 19, 0], [1, 11, 0], [1, 13, 0], [1, 15, 15], [1, 17, 30], [1, 20, 0],
  ],
};
const SEASON_START_SATURDAY = utc(2026, 8, 15);

// ------------------------------------------------------------------ helpers

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}
function roundTo(x: number, step: number): number {
  return Math.round(x / step) * step;
}

function marketValue(overall: number, age: number, role: Role): number {
  const ageF =
    age <= 19 ? 1.25 : age <= 23 ? 1.35 : age <= 27 ? 1.15 : age <= 29 ? 0.9 : age <= 31 ? 0.6 : age <= 33 ? 0.35 : 0.15;
  const raw = Math.min(150_000_000, 400_000 * Math.pow(1.165, overall - 55) * ageF * (role === 'GK' ? 0.65 : 1));
  if (raw < 1_000_000) return Math.max(50_000, roundTo(raw, 25_000));
  if (raw < 10_000_000) return roundTo(raw, 100_000);
  return roundTo(raw, 500_000);
}

function randomString(rng: Rng, len: number, alphabet: string): string {
  let s = '';
  for (let i = 0; i < len; i++) s += alphabet[rng.int(0, alphabet.length - 1)];
  return s;
}

function randomMoment(rng: Rng, fromMs: number, toMs: number): number {
  // whole minutes, to keep timestamps tidy
  const minutes = Math.floor((toMs - fromMs) / 60_000);
  return fromMs + rng.int(0, minutes) * 60_000;
}

type NameResult = { first: string; last: string; display: string };

function makeName(rng: Rng, country: Country, used: Set<string>): NameResult {
  for (let tries = 0; tries < 200; tries++) {
    const first = rng.pick(country.pool.first);
    let last = rng.pick(country.pool.last);
    let display = `${first} ${last}`;
    if (country.double_surname && rng.chance(country.double_surname)) {
      const second = rng.pick(country.pool.last);
      if (second !== last) {
        display = `${first} ${last}`;
        last = `${last} ${second}`;
      }
    }
    const full = `${first} ${last}`;
    if (isDenied(full) || isDenied(display)) continue;
    if (used.has(norm(full)) || used.has(norm(display))) continue;
    used.add(norm(full));
    used.add(norm(display));
    return { first, last, display };
  }
  throw new Error(`could not build a unique name for ${country.code}`);
}

// ------------------------------------------------------------------ build

export type Dataset = {
  leagues: League[];
  clubs: Club[];
  players: Player[];
  managers: Manager[];
  squads: Squad[];
  scouting_notes: ScoutingNote[];
  fixtures: Fixture[];
  transfer_listings: TransferListing[];
  predictions: Prediction[];
  badges: Map<string, string>; // relative path -> svg
};

export function build(): Dataset {
  const curated = JSON.parse(readFileSync(join(PKG, 'sources', 'clubs.curated.json'), 'utf8')) as Curated;

  // ---- leagues & clubs
  const leagues: League[] = [];
  const clubs: Club[] = [];
  const strength = new Map<number, number>();
  const leagueSlugOfClub = new Map<number, string>();
  const badges = new Map<string, string>();
  const clubRng = makeRng(PRNG_SEED, 'clubs');
  const badgeRng = makeRng(PRNG_SEED, 'badges');

  for (const L of curated.leagues) {
    const league: League = {
      id: leagues.length + 1,
      slug: L.slug,
      name: L.name,
      country: L.country,
      season: L.season,
      source_url: L.source_url,
    };
    leagues.push(league);

    const initials = new Map<string, string>();
    for (const c of L.clubs) initials.set(c.short_name, initialsFor(c.short_name));
    const counts = new Map<string, number>();
    for (const v of initials.values()) counts.set(v, (counts.get(v) ?? 0) + 1);
    for (const [k, v] of initials) if ((counts.get(v) ?? 0) > 1) initials.set(k, initialsLong(k));
    if (new Set(initials.values()).size !== initials.size) throw new Error(`duplicate badge initials in ${L.slug}`);

    const taken = new Set<string>();
    for (const c of L.clubs) {
      const slug = slugify(c.name);
      const colors = pickColors(badgeRng, taken);
      const club: Club = {
        id: clubs.length + 1,
        slug,
        name: c.name,
        short_name: c.short_name,
        league_id: league.id,
        city: c.city,
        stadium: c.stadium,
        founded: c.founded,
        colors,
        badge: `badges/${slug}.svg`,
      };
      clubs.push(club);
      strength.set(club.id, Math.round(clamp(clubRng.normal(70, 4), 62, 80)));
      leagueSlugOfClub.set(club.id, L.slug);
      badges.set(
        club.badge,
        badgeSvg({
          slug,
          shortName: c.short_name,
          initials: initials.get(c.short_name)!,
          primary: colors.primary,
          secondary: colors.secondary,
          variant: badgeRng.int(0, 4),
        }),
      );
    }
  }
  const clubById = new Map(clubs.map((c) => [c.id, c]));

  // ---- players
  const playerRng = makeRng(PRNG_SEED, 'players');
  const bioRng = makeRng(PRNG_SEED, 'bios');
  const usedNames = new Set<string>();
  type Draft = Omit<Player, 'id'> & { extra: PlayerExtra };
  const drafts: Draft[] = [];

  for (const club of clubs) {
    const leagueSlug = leagueSlugOfClub.get(club.id)!;
    const S = strength.get(club.id)!;
    const clubDrafts: Draft[] = [];
    const roles: { role: Role; depth: number }[] = [];
    for (const [role, n] of ROLES_PER_CLUB) for (let d = 0; d < n; d++) roles.push({ role, depth: d });
    const starIdx = playerRng.int(3, roles.length - 1); // one outfield standout per club

    roles.forEach(({ role, depth }, idx) => {
      const nat = playerRng.weighted(NATIONALITY_MIX[leagueSlug]!);
      const country = COUNTRIES[nat]!;
      const name = makeName(playerRng, country, usedNames);
      const age = playerRng.weighted(AGE_WEIGHTS);
      const birthMs = addDays(utc(2026 - age, 12, 20), -playerRng.int(0, 364));
      const dob = isoDate(birthMs);

      const perRole = ROLES_PER_CLUB.find(([r]) => r === role)![1];
      let depthAdj = depth === 0 ? 2 : depth === perRole - 1 && perRole > 2 ? -5 : -1;
      if (role === 'GK' && depth === 2) depthAdj = -9;
      const ageAdj = age <= 19 ? -6 : age <= 21 ? -3 : age >= 34 ? -3 : 0;
      const starAdj = idx === starIdx ? 7 : 0;
      const q = clamp(S + playerRng.normal(0, 3.5) + depthAdj + ageAdj + starAdj, 48, 93);

      const attrs = {} as Record<Attr, number>;
      for (const a of ATTRS) {
        attrs[a] = Math.round(clamp(q + OFFSETS[role][a] + playerRng.normal(0, 4), 5, 99));
      }
      let overall: number;
      if (role === 'GK') {
        overall = Math.round(q);
      } else {
        const w = WEIGHTS[role];
        let sum = 0;
        for (const a of ATTRS) sum += (w[a] ?? 0) * attrs[a];
        overall = Math.round(sum);
      }
      overall = clamp(overall, 1, 99);
      const top = ATTRS.reduce((best, a) => (attrs[a] > attrs[best] ? a : best), ATTRS[0]!);

      clubDrafts.push({
        club_id: club.id,
        first_name: name.first,
        last_name: name.last,
        display_name: name.display,
        position: ROLE_POSITION[role],
        nationality: nat,
        date_of_birth: dob,
        shirt_number: 0,
        ratings: { ...attrs, overall },
        market_value: marketValue(overall, age, role),
        bio: { en: '', es: '' },
        extra: { role, q, age, top },
      });
    });

    // shirt numbers: best players choose first
    const usedNumbers = new Set<number>();
    const byQuality = clubDrafts.slice().sort((a, b) => b.extra.q - a.extra.q || a.display_name.length - b.display_name.length);
    for (const d of byQuality) {
      const pref = PREFERRED_NUMBERS[d.extra.role].filter((n) => !usedNumbers.has(n));
      let num: number;
      if (pref.length) num = pref[0]!;
      else {
        const pool: number[] = [];
        for (let n = 2; n <= 45; n++) if (!usedNumbers.has(n)) pool.push(n);
        num = playerRng.pick(pool);
      }
      usedNumbers.add(num);
      d.shirt_number = num;
    }

    // bios
    for (const d of clubDrafts) {
      const country = COUNTRIES[d.nationality]!;
      d.bio = playerBio(bioRng, {
        name: d.display_name,
        age: d.extra.age,
        birth_year: Number(d.date_of_birth.slice(0, 4)),
        role: d.extra.role,
        country,
        club: club.short_name,
        home_grown: d.nationality === HOME_COUNTRY[leagueSlug] && bioRng.chance(0.35),
        overall: d.ratings.overall,
        club_strength: S,
        top_attr: d.extra.top,
      });
    }

    clubDrafts.sort(
      (a, b) => POSITION_ORDER[a.position] - POSITION_ORDER[b.position] || a.shirt_number - b.shirt_number,
    );
    drafts.push(...clubDrafts);
  }

  const players: Player[] = [];
  const extra = new Map<number, PlayerExtra>();
  drafts.forEach((d, i) => {
    const { extra: ex, ...rest } = d;
    const p: Player = { id: i + 1, ...rest };
    players.push(p);
    extra.set(p.id, ex);
  });
  const playerById = new Map(players.map((p) => [p.id, p]));

  // ---- managers (app users)
  const mRng = makeRng(PRNG_SEED, 'managers');
  const managers: Manager[] = [];
  const eplClubs = clubs.filter((c) => leagueSlugOfClub.get(c.id) === 'premier-league');
  const ligaClubs = clubs.filter((c) => leagueSlugOfClub.get(c.id) === 'primera-division');
  // The admin password is NOT committed: the loader generates one per install
  // (or takes REDCARD_ADMIN_PASSWORD). The PRNG draw is kept and discarded so
  // every other generated value stays byte-for-byte identical.
  void randomString(mRng, 16, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!#$%&*+-?@');
  managers.push({
    id: 1,
    username: 'admin',
    email: 'admin@redcard.local',
    display_name: 'RedCard Admin',
    role: 'admin',
    password: null,
    budget: 250_000_000,
    favourite_club_id: mRng.pick(clubs).id,
    locale: 'en',
    bio: 'RedCard! site administrator. Ping me if something looks broken.',
  });
  const locales = mRng.shuffle<'en' | 'es'>(['en', 'en', 'en', 'en', 'en', 'en', 'es', 'es', 'es', 'es', 'es']);
  const commonIdx = new Set(mRng.sample(locales.map((_, i) => i), 6));
  const commonPw = mRng.sample(COMMON_PASSWORDS, 6);
  const firstPools = { en: mRng.shuffle(MANAGER_FIRST.en), es: mRng.shuffle(MANAGER_FIRST.es) };
  const bioPools = { en: mRng.shuffle(MANAGER_BIOS.en), es: mRng.shuffle(MANAGER_BIOS.es) };
  const usedUsernames = new Set(['admin']);
  const usedManagerNames = new Set<string>(usedNames); // never reuse a player's name
  const handleWords = { en: ['gaffer', 'boss', 'scout', 'skipper'], es: ['mister', 'tactico', 'capo', 'ojeador'] };
  let pwCursor = 0;
  locales.forEach((locale, i) => {
    let first = '';
    let last = '';
    for (let t = 0; t < 100; t++) {
      first = firstPools[locale][(i + t) % firstPools[locale].length]!;
      last = mRng.pick(MANAGER_LAST[locale]);
      const full = `${first} ${last}`;
      if (!isDenied(full) && !usedManagerNames.has(norm(full))) break;
    }
    usedManagerNames.add(norm(`${first} ${last}`));
    let username = '';
    for (let t = 0; t < 100; t++) {
      const style = mRng.int(0, 3);
      username =
        style === 0
          ? `${handle(first)}.${handle(last)}`
          : style === 1
            ? `${handle(first)}_${handle(last)}${mRng.int(1, 99)}`
            : style === 2
              ? `${mRng.pick(handleWords[locale])}_${handle(first)}`
              : `${handle(first)}${handle(last).slice(0, 1)}${mRng.int(70, 99)}`;
      if (!usedUsernames.has(username)) break;
    }
    usedUsernames.add(username);
    const favPool = mRng.chance(0.8) ? (locale === 'en' ? eplClubs : ligaClubs) : clubs;
    managers.push({
      id: managers.length + 1,
      username,
      email: `${username}@redcard.local`,
      display_name: `${first} ${last}`,
      role: 'manager',
      password: commonIdx.has(i)
        ? commonPw[pwCursor++]!
        : randomString(mRng, 12, 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'),
      budget: roundTo(mRng.int(50_000_000, 120_000_000), 500_000),
      favourite_club_id: mRng.pick(favPool).id,
      locale,
      bio: bioPools[locale][i % bioPools[locale].length]!,
    });
  });

  // ---- squads (one per manager)
  const sRng = makeRng(PRNG_SEED, 'squads');
  const squads: Squad[] = [];
  const privateFlags = new Set(sRng.sample(managers.slice(1).map((m) => m.id), 5));
  privateFlags.add(1); // admin's squad is private
  const squadNamePools = { en: sRng.shuffle(SQUAD_NAMES.en), es: sRng.shuffle(SQUAD_NAMES.es) };
  const squadNameCursor = { en: 0, es: 0 };
  const QUOTA: readonly (readonly [Position, number])[] = [['GK', 2], ['DF', 5], ['MF', 5], ['FW', 3]];
  for (const m of managers) {
    const chosen: number[] = [];
    for (const [pos, n] of QUOTA) {
      const favs = players.filter((p) => p.position === pos && p.club_id === m.favourite_club_id);
      const good = players.filter((p) => p.position === pos && p.ratings.overall >= 70);
      const fromFav = pos === 'GK' ? 0 : sRng.int(0, 1);
      const picks = new Set<number>();
      for (const p of sRng.sample(favs, fromFav)) picks.add(p.id);
      for (const p of sRng.shuffle(good)) {
        if (picks.size >= n) break;
        picks.add(p.id);
      }
      chosen.push(...[...picks].sort((a, b) => a - b));
    }
    const name =
      m.role === 'admin'
        ? 'Admin All-Stars'
        : squadNamePools[m.locale][squadNameCursor[m.locale]++ % squadNamePools[m.locale].length]!;
    squads.push({
      id: squads.length + 1,
      manager_id: m.id,
      name,
      formation: sRng.pick(FORMATIONS),
      is_private: privateFlags.has(m.id),
      player_ids: chosen,
    });
  }

  // ---- scouting notes
  const nRng = makeRng(PRNG_SEED, 'notes');
  type NoteDraft = Omit<ScoutingNote, 'id' | 'created_at'> & { ts: number };
  const noteDrafts: NoteDraft[] = [];
  const NOTE_FROM = utc(2026, 1, 5);
  const NOTE_TO = utc(2026, 12, 19, 23, 0);
  const opponentFor = (clubId: number): string => {
    const league = clubById.get(clubId)!.league_id;
    return nRng.pick(clubs.filter((c) => c.league_id === league && c.id !== clubId)).short_name;
  };
  const regularNote = (m: Manager, p: Player): { title: string; body: string } => {
    const ex = extra.get(p.id)!;
    return scoutingNote(
      nRng,
      {
        name: p.display_name,
        role: ex.role,
        club: clubById.get(p.club_id)!.short_name,
        opponent: opponentFor(p.club_id),
        value: p.market_value,
        strength: strengthSentence(nRng, ex.role, ex.top),
        weakness: weaknessSentence(nRng),
      },
      m.locale,
    );
  };

  // admin: a couple of juicy-but-harmless private notes (future IDOR targets)
  {
    const admin = managers[0]!;
    const adminSquad = new Set(squads[0]!.player_ids);
    const target = players
      .filter((p) => !adminSquad.has(p.id))
      .sort((a, b) => b.market_value - a.market_value || a.id - b.id)[0]!;
    const bid = roundTo(target.market_value * 1.2, 500_000);
    const targetClub = clubById.get(target.club_id)!;
    noteDrafts.push(
      {
        manager_id: admin.id,
        player_id: target.id,
        title: `Secret transfer plan: ${target.display_name}`,
        body:
          `The board has approved a bid of ${eurFullEn(bid)} for ${target.display_name} (${targetClub.name}). ` +
          'Submit it on 2 January at 09:00, before the window gets busy. Do not mention this anywhere public.',
        visibility: 'private',
        ts: utc(2026, 12, 14, 21, 37),
      },
      {
        manager_id: admin.id,
        player_id: squads[0]!.player_ids[0]!,
        title: 'Emergency budget reserve',
        body:
          `Reserve for emergency budget top-ups: ${eurFullEn(120_000_000)}. ` +
          'Only the board and I know it exists. Keep this note private.',
        visibility: 'private',
        ts: utc(2026, 11, 2, 8, 15),
      },
      {
        manager_id: admin.id,
        player_id: squads[0]!.player_ids[squads[0]!.player_ids.length - 1]!,
        title: 'Welcome to RedCard!',
        body: 'Welcome, managers! Build your squad, keep an eye on the transfer market and good luck this season.',
        visibility: 'public',
        ts: utc(2026, 8, 1, 10, 0),
      },
    );
    const extraTarget = nRng.pick(players.filter((p) => p.ratings.overall >= 72 && p.id !== target.id));
    noteDrafts.push({
      manager_id: admin.id,
      player_id: extraTarget.id,
      ...regularNote(admin, extraTarget),
      visibility: 'private',
      ts: randomMoment(nRng, NOTE_FROM, NOTE_TO),
    });
  }
  for (const m of managers.slice(1)) {
    const squad = squads.find((s) => s.manager_id === m.id)!;
    const count = nRng.int(3, 6);
    const seen = new Set<number>();
    for (let k = 0; k < count; k++) {
      let p: Player;
      do {
        p = nRng.chance(0.5)
          ? playerById.get(nRng.pick(squad.player_ids))!
          : nRng.pick(players.filter((x) => x.ratings.overall >= 66));
      } while (seen.has(p.id));
      seen.add(p.id);
      noteDrafts.push({
        manager_id: m.id,
        player_id: p.id,
        ...regularNote(m, p),
        visibility: nRng.chance(0.8) ? 'private' : 'public',
        ts: randomMoment(nRng, NOTE_FROM, NOTE_TO),
      });
    }
  }
  noteDrafts.sort((a, b) => a.manager_id - b.manager_id || a.ts - b.ts);
  const scouting_notes: ScoutingNote[] = noteDrafts.map(({ ts, ...n }, i) => ({
    id: i + 1,
    manager_id: n.manager_id,
    player_id: n.player_id,
    title: n.title,
    body: n.body,
    visibility: n.visibility,
    created_at: isoDateTime(ts),
  }));

  // ---- fixtures
  const fRng = makeRng(PRNG_SEED, 'fixtures');
  type FixtureDraft = Omit<Fixture, 'id'> & { ts: number };
  const fixtureDrafts: FixtureDraft[] = [];
  for (const league of leagues) {
    const teamIds = fRng.shuffle(clubs.filter((c) => c.league_id === league.id).map((c) => c.id));
    const rounds = doubleRoundRobin(teamIds.length);
    rounds.forEach((pairs, r) => {
      const matchday = r + 1;
      const saturday = addDays(SEASON_START_SATURDAY, 7 * r);
      const slots = fRng.shuffle(SLOTS[league.slug]!);
      pairs.forEach(([h, a], i) => {
        const [dayOff, hour, minute] = slots[i]!;
        const ts = addDays(saturday, dayOff) + hour * 3_600_000 + minute * 60_000;
        const home = teamIds[h]!;
        const away = teamIds[a]!;
        const finished = ts < REF_MS;
        let hg: number | null = null;
        let ag: number | null = null;
        if (finished) {
          const diff = (strength.get(home)! - strength.get(away)!) / 12;
          hg = Math.min(7, fRng.poisson(1.45 * Math.exp(diff)));
          ag = Math.min(7, fRng.poisson(1.1 * Math.exp(-diff)));
        }
        fixtureDrafts.push({
          league_id: league.id,
          matchday,
          kickoff: isoDateTime(ts),
          home_club_id: home,
          away_club_id: away,
          status: finished ? 'finished' : 'scheduled',
          home_goals: hg,
          away_goals: ag,
          ts,
        });
      });
    });
  }
  fixtureDrafts.sort(
    (a, b) => a.league_id - b.league_id || a.matchday - b.matchday || a.ts - b.ts || a.home_club_id - b.home_club_id,
  );
  const fixtures: Fixture[] = fixtureDrafts.map(({ ts: _ts, ...f }, i) => ({ id: i + 1, ...f }));

  // ---- transfer listings
  const tRng = makeRng(PRNG_SEED, 'listings');
  type ListingDraft = Omit<TransferListing, 'id' | 'created_at'> & { ts: number };
  const listingDrafts: ListingDraft[] = [];
  const listed = new Set<number>();
  const LIST_FROM = utc(2026, 11, 15);
  const LIST_TO = utc(2026, 12, 19, 22, 0);
  const sellers = managers.filter((m) => m.role === 'manager');
  const addListing = (p: Player, seller: number | null) => {
    listed.add(p.id);
    listingDrafts.push({
      player_id: p.id,
      seller_manager_id: seller,
      asking_price: Math.max(100_000, roundTo(p.market_value * tRng.float(0.9, 1.5), 100_000)),
      status: 'open',
      ts: randomMoment(tRng, LIST_FROM, LIST_TO),
    });
  };
  while (listingDrafts.length < 12) {
    const m = tRng.pick(sellers);
    const squad = squads.find((s) => s.manager_id === m.id)!;
    const p = playerById.get(tRng.pick(squad.player_ids))!;
    if (!listed.has(p.id)) addListing(p, m.id);
  }
  const clubPool = players.filter((p) => p.ratings.overall >= 60);
  while (listingDrafts.length < 30) {
    const p = tRng.pick(clubPool);
    if (!listed.has(p.id)) addListing(p, null);
  }
  listingDrafts.sort((a, b) => a.ts - b.ts || a.player_id - b.player_id);
  const transfer_listings: TransferListing[] = listingDrafts.map(({ ts, ...l }, i) => ({
    id: i + 1,
    player_id: l.player_id,
    seller_manager_id: l.seller_manager_id,
    asking_price: l.asking_price,
    status: l.status,
    created_at: isoDateTime(ts),
  }));

  // ---- match predictions (v0.3): the managers' score predictions on finished
  // fixtures and on the next week's games, so the leaderboard isn't empty. Each
  // manager plays a share of the fixtures and guesses from the clubs' strengths,
  // never from the result. Points are computed by the loader.
  const pRng = makeRng(PRNG_SEED, 'predictions');
  const PREDICT_UNTIL = addDays(REF_MS, 7);
  type PredictionDraft = Omit<Prediction, 'id' | 'created_at'> & { ts: number; kick: number };
  const predictionDrafts: PredictionDraft[] = [];
  for (const m of managers.filter((x) => x.role === 'manager')) {
    const activity = pRng.float(0.3, 0.65);
    const optimism = pRng.float(0.8, 1.25);
    for (const f of fixtures) {
      const kick = Date.parse(f.kickoff);
      if (kick >= PREDICT_UNTIL) continue;
      if (!pRng.chance(activity)) continue;
      const diff = (strength.get(f.home_club_id)! - strength.get(f.away_club_id)!) / 12;
      const home_goals = Math.min(5, pRng.poisson(1.4 * optimism * Math.exp(diff)));
      const away_goals = Math.min(5, pRng.poisson(1.1 * optimism * Math.exp(-diff)));
      // Made 2 h to 3 days before kickoff, and never after the season anchor.
      const ts = Math.min(kick - pRng.int(120, 72 * 60) * 60_000, ANCHOR_MS - pRng.int(60, 600) * 60_000);
      predictionDrafts.push({ manager_id: m.id, fixture_id: f.id, home_goals, away_goals, ts, kick });
    }
  }
  predictionDrafts.sort((a, b) => a.kick - b.kick || a.fixture_id - b.fixture_id || a.manager_id - b.manager_id);
  const predictions: Prediction[] = predictionDrafts.map((p, i) => ({
    id: i + 1,
    manager_id: p.manager_id,
    fixture_id: p.fixture_id,
    home_goals: p.home_goals,
    away_goals: p.away_goals,
    created_at: isoDateTime(Math.floor(p.ts / 60_000) * 60_000),
  }));

  // sanity: ages within range at the reference date
  for (const p of players) {
    const age = ageOn(p.date_of_birth, REF_MS);
    if (age < 17 || age > 37) throw new Error(`age out of range for player ${p.id}`);
  }

  return { leagues, clubs, players, managers, squads, scouting_notes, fixtures, transfer_listings, predictions, badges };
}

// ------------------------------------------------------------------ write

export const SOURCE_FILES = [
  'sources/clubs.curated.json',
  'sources/openfootball/football.json/2026-27/en.1.json',
  'sources/openfootball/football.json/2026-27/es.1.json',
  'sources/openfootball/clubs/europe/england/eng.clubs.txt',
  'sources/openfootball/clubs/europe/spain/es.clubs.txt',
  'sources/openfootball/clubs/europe/spain/es.stadiums.txt',
];

export function write(ds: Dataset, outRoot: string): string[] {
  const dataDir = join(outRoot, 'data');
  const badgeDir = join(outRoot, 'badges');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(badgeDir, { recursive: true });

  const meta = {
    generator_version: GENERATOR_VERSION,
    prng_seed: PRNG_SEED,
    reference_date: REFERENCE_DATE,
    season_anchor: SEASON_ANCHOR,
    generated_from: SOURCE_FILES,
    counts: {
      leagues: ds.leagues.length,
      clubs: ds.clubs.length,
      players: ds.players.length,
      managers: ds.managers.length,
      squads: ds.squads.length,
      scouting_notes: ds.scouting_notes.length,
      fixtures: ds.fixtures.length,
      fixtures_finished: ds.fixtures.filter((f) => f.status === 'finished').length,
      transfer_listings: ds.transfer_listings.length,
      predictions: ds.predictions.length,
      badges: ds.badges.size,
    },
  };

  const files: Record<string, unknown> = {
    'leagues.json': ds.leagues,
    'clubs.json': ds.clubs,
    'players.json': ds.players,
    'managers.json': ds.managers,
    'squads.json': ds.squads,
    'scouting_notes.json': ds.scouting_notes,
    'fixtures.json': ds.fixtures,
    'transfer_listings.json': ds.transfer_listings,
    'predictions.json': ds.predictions,
    'meta.json': meta,
  };
  const written: string[] = [];
  for (const [name, value] of Object.entries(files)) {
    writeFileSync(join(dataDir, name), JSON.stringify(value, null, 2) + '\n');
    written.push(`data/${name}`);
  }
  for (const [rel, svg] of ds.badges) {
    writeFileSync(join(outRoot, rel), svg);
    written.push(rel);
  }
  // remove stale outputs from older runs
  for (const f of readdirSync(dataDir)) if (f.endsWith('.json') && !(f in files)) rmSync(join(dataDir, f));
  for (const f of readdirSync(badgeDir)) if (f.endsWith('.svg') && !ds.badges.has(`badges/${f}`)) rmSync(join(badgeDir, f));
  return written;
}

function main(): void {
  const i = process.argv.indexOf('--out');
  const out = i >= 0 && process.argv[i + 1] ? resolve(process.argv[i + 1]!) : PKG;
  const ds = build();
  const written = write(ds, out);
  console.log(
    `RedCard! seed v${GENERATOR_VERSION} (seed ${PRNG_SEED}): ${ds.leagues.length} leagues, ${ds.clubs.length} clubs, ` +
      `${ds.players.length} players, ${ds.managers.length} managers, ${ds.squads.length} squads, ` +
      `${ds.scouting_notes.length} notes, ${ds.fixtures.length} fixtures, ${ds.transfer_listings.length} listings, ` +
      `${ds.predictions.length} predictions, ` +
      `${ds.badges.size} badges -> ${out} (${written.length} files)`,
  );
}

if (import.meta.main) main();
