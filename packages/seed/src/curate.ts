// Curates the raw openfootball snapshot (sources/openfootball/**) into
// sources/clubs.curated.json, the only club-facts input of generate.ts.
//
// Offline and deterministic: it only reads files already committed under
// sources/openfootball. Run: node src/curate.ts
//
// Rules:
// - The club list is the team list of the 2026/27 season files (football.json).
// - name      = the team name exactly as written in the season file.
// - founded   = year from the clubs/*.clubs.txt entry, else null.
// - stadium   = "@ <stadium>" from the clubs entry (England) or, for Spain,
//               the non-demolished es.stadiums.txt entry whose "# <club>"
//               comment names the club; else null.
// - city      = location of the clubs entry, without district/region.
// - short_name = a hand-picked name that MUST be one of the club's names or
//               aliases in openfootball (checked below), so it is still sourced.
// Nothing is invented: missing facts stay null.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(PKG, 'sources');

export const FOOTBALL_JSON_COMMIT = 'e6744429ee395bc86f247348c6184bb08d4eb361';
export const CLUBS_COMMIT = 'ae3800227c449447b3a337fc0aac79a8f02f4c8b';

type ClubEntry = {
  name: string;
  aliases: string[];
  founded: number | null;
  stadium: string | null;
  city: string | null;
  file: string;
  line: number;
};

type StadiumEntry = { name: string; club_comment: string; file: string; line: number };

type LeagueDef = {
  slug: string;
  name: string;
  country: string;
  season: string;
  season_file: string;
  clubs_file: string;
  stadiums_file: string | null;
  short_names: Record<string, string>;
};

const LEAGUES: LeagueDef[] = [
  {
    slug: 'premier-league',
    name: 'English Premier League',
    country: 'England',
    season: '2026/27',
    season_file: 'openfootball/football.json/2026-27/en.1.json',
    clubs_file: 'openfootball/clubs/europe/england/eng.clubs.txt',
    stadiums_file: null,
    short_names: {
      'AFC Bournemouth': 'Bournemouth',
      'Arsenal FC': 'Arsenal',
      'Aston Villa FC': 'Aston Villa',
      'Brentford FC': 'Brentford',
      'Brighton & Hove Albion FC': 'Brighton',
      'Chelsea FC': 'Chelsea',
      'Coventry City FC': 'Coventry City',
      'Crystal Palace FC': 'Crystal Palace',
      'Everton FC': 'Everton',
      'Fulham FC': 'Fulham',
      'Hull City AFC': 'Hull City',
      'Ipswich Town FC': 'Ipswich Town',
      'Leeds United FC': 'Leeds United',
      'Liverpool FC': 'Liverpool',
      'Manchester City FC': 'Manchester City',
      'Manchester United FC': 'Manchester United',
      'Newcastle United FC': 'Newcastle United',
      'Nottingham Forest FC': 'Nottingham Forest',
      'Sunderland AFC': 'Sunderland',
      'Tottenham Hotspur FC': 'Tottenham Hotspur',
    },
  },
  {
    slug: 'primera-division',
    name: 'Primera División',
    country: 'Spain',
    season: '2026/27',
    season_file: 'openfootball/football.json/2026-27/es.1.json',
    clubs_file: 'openfootball/clubs/europe/spain/es.clubs.txt',
    stadiums_file: 'openfootball/clubs/europe/spain/es.stadiums.txt',
    short_names: {
      'Athletic Club': 'Athletic Club',
      'CA Osasuna': 'Osasuna',
      'Club Atlético de Madrid': 'Atlético Madrid',
      'Deportivo Alavés': 'Alavés',
      'Elche CF': 'Elche',
      'FC Barcelona': 'Barcelona',
      'Getafe CF': 'Getafe',
      'Levante UD': 'Levante',
      'Málaga CF': 'Málaga',
      'RC Celta de Vigo': 'Celta Vigo',
      'RC Deportivo La Coruña': 'Deportivo La Coruña',
      'RCD Espanyol de Barcelona': 'Espanyol',
      'Rayo Vallecano de Madrid': 'Rayo Vallecano',
      'Real Betis Balompié': 'Real Betis',
      'Real Madrid CF': 'Real Madrid',
      'Real Racing Club de Santander': 'Racing Santander',
      'Real Sociedad de Fútbol': 'Real Sociedad',
      'Sevilla FC': 'Sevilla',
      'Valencia CF': 'Valencia',
      'Villarreal CF': 'Villarreal',
    },
  },
];

export function norm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function stripComment(line: string): string {
  const i = line.indexOf('#');
  return (i >= 0 ? line.slice(0, i) : line).replace(/\s+$/, '');
}

function cleanName(s: string): string {
  return s
    .replace(/\$/g, '') // sponsor markup, e.g. $Emirates$ Stadium
    .replace(/\[[a-z]{2}\]/g, '') // language tags, e.g. [en]
    .replace(/\(\s*\d{0,4}\s*-\s*\d{0,4}\s*\)/g, '') // (1898-1901), (-2017)
    .replace(/\s+/g, ' ')
    .trim();
}

function parseClubs(rel: string): ClubEntry[] {
  const lines = readFileSync(join(SRC, rel), 'utf8').split('\n');
  const out: ClubEntry[] = [];
  let current: ClubEntry | null = null;
  lines.forEach((raw, idx) => {
    const line = stripComment(raw);
    const t = line.trim();
    if (t === '' || t.startsWith('=')) return;
    if (t.startsWith('|')) {
      if (current) {
        for (const a of t.split('|')) {
          const c = cleanName(a);
          if (c) current.aliases.push(c);
        }
      }
      return;
    }
    if (/^[ivx]+\)/.test(t)) {
      current = null; // reserve ("B") team: ignore it and its aliases
      return;
    }
    const parts = t.split(',').map((p) => p.trim()).filter((p) => p !== '');
    const head = parts.shift() ?? '';
    const entry: ClubEntry = {
      name: cleanName(head),
      aliases: [],
      founded: null,
      stadium: null,
      city: null,
      file: rel,
      line: idx + 1,
    };
    for (const p of parts) {
      if (/^\d{4}$/.test(p)) entry.founded = Number(p);
      else if (p.startsWith('@')) entry.stadium = cleanName(p.slice(1));
      else if (entry.city === null) entry.city = cleanName(p.split('›')[0]!.replace(/\(.*\)/, ''));
    }
    out.push(entry);
    current = entry;
  });
  return out;
}

function parseStadiums(rel: string): StadiumEntry[] {
  const lines = readFileSync(join(SRC, rel), 'utf8').split('\n');
  const out: StadiumEntry[] = [];
  lines.forEach((raw, idx) => {
    const t = raw.trim();
    if (t === '' || t.startsWith('=') || t.startsWith('|') || t.startsWith('#')) return;
    if (/^\s/.test(raw)) return; // indented address lines
    const hash = raw.indexOf('#');
    if (hash < 0) return; // no club comment -> cannot link to a club
    const body = raw.slice(0, hash);
    const comment = raw.slice(hash).replace(/^#+/, '').trim();
    if (/\(\s*-\s*\d{4}\s*\)/.test(body)) return; // demolished / closed stadium
    const name = cleanName(body.split(',')[0]!);
    out.push({ name, club_comment: comment, file: rel, line: idx + 1 });
  });
  return out;
}

function namesOf(c: ClubEntry): string[] {
  return [c.name, ...c.aliases];
}

export type CuratedClub = {
  name: string;
  short_name: string;
  city: string | null;
  stadium: string | null;
  founded: number | null;
  sources: string[];
};

export type CuratedLeague = {
  slug: string;
  name: string;
  country: string;
  season: string;
  source_url: string;
  clubs: CuratedClub[];
};

function curate(): { leagues: CuratedLeague[] } {
  const leagues: CuratedLeague[] = [];
  for (const L of LEAGUES) {
    const season = JSON.parse(readFileSync(join(SRC, L.season_file), 'utf8')) as {
      matches: { team1: string; team2: string }[];
    };
    const teams = [...new Set(season.matches.flatMap((m) => [m.team1, m.team2]))].sort();
    if (teams.length !== 20) throw new Error(`${L.slug}: expected 20 teams, got ${teams.length}`);
    const clubs = parseClubs(L.clubs_file);
    const stadiums = L.stadiums_file ? parseStadiums(L.stadiums_file) : [];
    const curated: CuratedClub[] = [];
    for (const team of teams) {
      const hits = clubs.filter((c) => namesOf(c).some((n) => norm(n) === norm(team)));
      if (hits.length !== 1) throw new Error(`${L.slug}: ${hits.length} club entries match "${team}"`);
      const c = hits[0]!;
      const short = L.short_names[team];
      if (!short) throw new Error(`no short name for ${team}`);
      if (!namesOf(c).some((n) => norm(n) === norm(short)) && norm(short) !== norm(team)) {
        throw new Error(`short name "${short}" is not an openfootball name/alias of ${team}`);
      }
      const sources = [`sources/${L.season_file}`, `sources/${c.file}#L${c.line}`];
      let stadium = c.stadium;
      if (stadium === null && stadiums.length) {
        const s = stadiums.filter((st) => namesOf(c).some((n) => norm(n) === norm(st.club_comment)));
        if (s.length > 1) throw new Error(`ambiguous stadium for ${team}`);
        if (s.length === 1) {
          stadium = s[0]!.name;
          sources.push(`sources/${s[0]!.file}#L${s[0]!.line}`);
        }
      }
      curated.push({ name: team, short_name: short, city: c.city, stadium, founded: c.founded, sources });
    }
    leagues.push({
      slug: L.slug,
      name: L.name,
      country: L.country,
      season: L.season,
      source_url: `https://github.com/openfootball/football.json/blob/${FOOTBALL_JSON_COMMIT}/${L.season_file.replace('openfootball/football.json/', '')}`,
      clubs: curated,
    });
  }
  return { leagues };
}

const result = curate();
const outFile = join(SRC, 'clubs.curated.json');
writeFileSync(outFile, JSON.stringify(result, null, 2) + '\n');
for (const l of result.leagues) {
  const nulls = l.clubs.flatMap((c) =>
    (['city', 'stadium', 'founded'] as const).filter((k) => c[k] === null).map((k) => `${c.short_name}.${k}`),
  );
  console.log(`${l.slug}: ${l.clubs.length} clubs; null facts (${nulls.length}): ${nulls.join(', ') || 'none'}`);
}
console.log(`wrote ${outFile}`);
