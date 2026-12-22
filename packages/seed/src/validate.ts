// Self-check for the committed seed data: schema basics, referential
// integrity, uniqueness, counts, the fictional-names denylist, badge safety,
// and determinism (two fresh generator runs must equal the committed files).
//   node src/validate.ts

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Club, Fixture, League, Manager, Player, Prediction, ScoutingNote, Squad, TransferListing } from './generate.ts';
import { COUNTRIES } from './lib/names.ts';
import { isDenied } from './lib/denylist.ts';
import { ageOn, norm, utc } from './lib/text-utils.ts';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REF_MS = utc(2026, 12, 20);

let failures = 0;
let checks = 0;
function check(cond: unknown, msg: string): void {
  checks++;
  if (!cond) {
    failures++;
    if (failures <= 50) console.error(`  ✗ ${msg}`);
  }
}
function section(name: string): void {
  console.log(`• ${name}`);
}

function load<T>(name: string): T {
  return JSON.parse(readFileSync(join(PKG, 'data', name), 'utf8')) as T;
}

function idsOk(rows: { id: number }[], label: string): void {
  rows.forEach((r, i) => check(r.id === i + 1, `${label}: ids must be 1..n in order (row ${i} has id ${r.id})`));
}
const isInt = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x);
const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const leagues = load<League[]>('leagues.json');
const clubs = load<Club[]>('clubs.json');
const players = load<Player[]>('players.json');
const managers = load<Manager[]>('managers.json');
const squads = load<Squad[]>('squads.json');
const notes = load<ScoutingNote[]>('scouting_notes.json');
const fixtures = load<Fixture[]>('fixtures.json');
const listings = load<TransferListing[]>('transfer_listings.json');
const predictions = load<Prediction[]>('predictions.json');
const meta = load<{ counts: Record<string, number>; prng_seed: number; generator_version: string; season_anchor: string }>(
  'meta.json',
);

const clubById = new Map(clubs.map((c) => [c.id, c]));
const playerById = new Map(players.map((p) => [p.id, p]));
const managerById = new Map(managers.map((m) => [m.id, m]));

section('leagues');
idsOk(leagues, 'leagues');
check(leagues.length === 2, 'expected 2 leagues');
for (const l of leagues) {
  check(l.slug && l.name && l.country && l.season === '2026/27', `league ${l.id} fields`);
  check(l.source_url.startsWith('https://github.com/openfootball/'), `league ${l.id} source_url`);
}

section('clubs');
idsOk(clubs, 'clubs');
check(clubs.length === 40, 'expected 40 clubs');
check(new Set(clubs.map((c) => c.slug)).size === clubs.length, 'club slugs unique');
const curated = JSON.parse(readFileSync(join(PKG, 'sources', 'clubs.curated.json'), 'utf8')) as {
  leagues: { slug: string; clubs: { name: string; short_name: string; city: string | null; stadium: string | null; founded: number | null }[] }[];
};
const curatedByName = new Map(curated.leagues.flatMap((l) => l.clubs.map((c) => [c.name, c] as const)));
for (const l of leagues) check(clubs.filter((c) => c.league_id === l.id).length === 20, `league ${l.slug} has 20 clubs`);
for (const c of clubs) {
  check(leagues.some((l) => l.id === c.league_id), `club ${c.id} league_id`);
  check(/^#[0-9A-F]{6}$/.test(c.colors.primary) && /^#[0-9A-F]{6}$/.test(c.colors.secondary), `club ${c.id} colours`);
  check(c.badge === `badges/${c.slug}.svg` && existsSync(join(PKG, c.badge)), `club ${c.id} badge file`);
  const src = curatedByName.get(c.name);
  check(
    src && src.short_name === c.short_name && src.city === c.city && src.stadium === c.stadium && src.founded === c.founded,
    `club ${c.id} facts match the curated openfootball snapshot`,
  );
}

section('badges');
const badgeFiles = readdirSync(join(PKG, 'badges')).filter((f) => f.endsWith('.svg'));
check(badgeFiles.length === clubs.length, 'one badge per club, no extras');
for (const f of badgeFiles) {
  const svg = readFileSync(join(PKG, 'badges', f), 'utf8');
  const size = statSync(join(PKG, 'badges', f)).size;
  check(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.trimEnd().endsWith('</svg>'), `${f} well-formed`);
  check(!/<script|on[a-z]+=|href|<image|<foreignObject/i.test(svg), `${f} has no scripts/handlers/external refs`);
  check((svg.match(/https?:\/\//g) ?? []).length === 1, `${f} has no URLs besides the SVG namespace`);
  check(size > 400 && size < 4096, `${f} size ${size} B`);
}

section('players');
idsOk(players, 'players');
const fullNames = new Set<string>();
for (const c of clubs) {
  const ps = players.filter((p) => p.club_id === c.id);
  check(ps.length === 24, `club ${c.id} has 24 players (got ${ps.length})`);
  const mix = { GK: 0, DF: 0, MF: 0, FW: 0 } as Record<string, number>;
  for (const p of ps) mix[p.position] = (mix[p.position] ?? 0) + 1;
  check(mix.GK === 3 && mix.DF === 8 && mix.MF === 8 && mix.FW === 5, `club ${c.id} position mix 3/8/8/5`);
  const nums = ps.map((p) => p.shirt_number);
  check(new Set(nums).size === nums.length, `club ${c.id} shirt numbers unique`);
}
for (const p of players) {
  check(clubById.has(p.club_id), `player ${p.id} club_id`);
  check(['GK', 'DF', 'MF', 'FW'].includes(p.position), `player ${p.id} position`);
  check(/^[A-Z]{2}$/.test(p.nationality) && p.nationality in COUNTRIES, `player ${p.id} nationality`);
  check(/^\d{4}-\d{2}-\d{2}$/.test(p.date_of_birth), `player ${p.id} dob format`);
  const age = ageOn(p.date_of_birth, REF_MS);
  check(age >= 17 && age <= 37, `player ${p.id} age ${age} in 17..37`);
  check(isInt(p.shirt_number) && p.shirt_number >= 1 && p.shirt_number <= 99, `player ${p.id} shirt number`);
  for (const [k, v] of Object.entries(p.ratings)) check(isInt(v) && v >= 1 && v <= 99, `player ${p.id} rating ${k}`);
  check(isInt(p.market_value) && p.market_value > 0, `player ${p.id} market_value`);
  check(p.first_name && p.last_name && p.display_name, `player ${p.id} names`);
  const full = norm(`${p.first_name} ${p.last_name}`);
  check(!fullNames.has(full), `player ${p.id} full name unique`);
  fullNames.add(full);
  check(!isDenied(`${p.first_name} ${p.last_name}`) && !isDenied(p.display_name), `player ${p.id} not a famous real name`);
  for (const lang of ['en', 'es'] as const) {
    const b = p.bio[lang];
    const sentences = (b.match(/[.!?](\s|$)/g) ?? []).length;
    check(b.length > 40 && sentences >= 2 && sentences <= 3, `player ${p.id} bio.${lang} has 2-3 sentences`);
    check(!/[<>]/.test(b), `player ${p.id} bio.${lang} is plain text`);
  }
}
// rough correlation sanity: overall vs value
{
  const hi = players.filter((p) => p.ratings.overall >= 80);
  const lo = players.filter((p) => p.ratings.overall <= 60);
  const avg = (xs: Player[]) => xs.reduce((s, p) => s + p.market_value, 0) / xs.length;
  check(hi.length > 0 && lo.length > 0 && avg(hi) > 5 * avg(lo), 'market value correlates with overall');
}

section('managers');
idsOk(managers, 'managers');
check(managers.length >= 10, 'about 12 managers');
const admins = managers.filter((m) => m.role === 'admin');
check(admins.length === 1 && admins[0]!.username === 'admin' && admins[0]!.id === 1, 'exactly one admin, id 1, username admin');
check(admins[0]?.password === null, 'admin password is null (generated per install by the loader)');
check(new Set(managers.map((m) => m.username)).size === managers.length, 'usernames unique');
check(new Set(managers.map((m) => m.email)).size === managers.length, 'emails unique');
for (const m of managers) {
  check(m.role === 'admin' || m.role === 'manager', `manager ${m.id} role`);
  check(/^[a-z0-9._]+@redcard\.local$/.test(m.email) && m.email === `${m.username}@redcard.local`, `manager ${m.id} email`);
  check(m.locale === 'en' || m.locale === 'es', `manager ${m.id} locale`);
  check(clubById.has(m.favourite_club_id), `manager ${m.id} favourite_club_id`);
  check(isInt(m.budget) && m.budget > 0, `manager ${m.id} budget`);
  if (m.role !== 'admin') {
    check(typeof m.password === 'string' && m.password.length >= 6, `manager ${m.id} password`);
  }
  check(!isDenied(m.display_name), `manager ${m.id} not a famous name`);
}
check(new Set(managers.map((m) => m.locale)).size === 2, 'mix of en/es locales');

section('squads');
idsOk(squads, 'squads');
check(squads.length === managers.length, 'one squad per manager');
check(new Set(squads.map((s) => s.manager_id)).size === squads.length, 'squad manager_ids unique');
for (const s of squads) {
  check(managerById.has(s.manager_id), `squad ${s.id} manager_id`);
  check(s.player_ids.length === 15 && new Set(s.player_ids).size === 15, `squad ${s.id} has 15 distinct players`);
  check(s.player_ids.every((id) => playerById.has(id)), `squad ${s.id} player_ids exist`);
  check(/^\d(-\d)+$/.test(s.formation), `squad ${s.id} formation`);
  check(typeof s.is_private === 'boolean', `squad ${s.id} is_private`);
}
const privCount = squads.filter((s) => s.is_private).length;
check(privCount >= squads.length / 3 && privCount <= (2 * squads.length) / 3, 'about half the squads are private');

section('scouting notes');
idsOk(notes, 'scouting_notes');
for (const m of managers) {
  const n = notes.filter((x) => x.manager_id === m.id).length;
  check(n >= 3 && n <= 6, `manager ${m.id} has 3-6 notes (got ${n})`);
}
for (const n of notes) {
  check(managerById.has(n.manager_id) && playerById.has(n.player_id), `note ${n.id} references`);
  check(n.visibility === 'private' || n.visibility === 'public', `note ${n.id} visibility`);
  check(ISO_DT.test(n.created_at) && n.created_at.startsWith('2026-'), `note ${n.id} created_at in 2026`);
  check(n.title.length > 0 && n.body.length > 0 && !/[<>]/.test(n.title + n.body), `note ${n.id} plain text`);
}
check(notes.filter((n) => n.visibility === 'private').length > notes.length / 2, 'notes mostly private');
check(
  notes.some((n) => n.manager_id === 1 && n.visibility === 'private' && /secret transfer plan/i.test(n.title)),
  'admin has a private "secret transfer plan" note',
);

section('fixtures');
idsOk(fixtures, 'fixtures');
for (const l of leagues) {
  const fx = fixtures.filter((f) => f.league_id === l.id);
  const teamIds = clubs.filter((c) => c.league_id === l.id).map((c) => c.id);
  check(fx.length === 380, `league ${l.slug}: 380 fixtures`);
  for (let md = 1; md <= 38; md++) {
    const day = fx.filter((f) => f.matchday === md);
    const seen = day.flatMap((f) => [f.home_club_id, f.away_club_id]);
    check(day.length === 10 && new Set(seen).size === 20, `league ${l.slug} md ${md}: every club plays once`);
  }
  const pairs = new Set(fx.map((f) => `${f.home_club_id}-${f.away_club_id}`));
  check(pairs.size === 380, `league ${l.slug}: each ordered home/away pair once`);
  for (const a of teamIds) for (const b of teamIds) if (a !== b) check(pairs.has(`${a}-${b}`), `league ${l.slug}: ${a} hosts ${b}`);
  for (const t of teamIds) {
    const venues = fx
      .filter((f) => f.home_club_id === t || f.away_club_id === t)
      .sort((x, y) => x.matchday - y.matchday)
      .map((f) => (f.home_club_id === t ? 'H' : 'A'))
      .join('');
    const longest = Math.max(...(venues.match(/H+|A+/g) ?? ['']).map((s) => s.length));
    check(venues.length === 38 && longest <= 3, `club ${t}: 38 games, max 3 home/away in a row (got ${longest})`);
  }
}
let prevKick = '';
for (const f of fixtures) {
  check(clubById.get(f.home_club_id)?.league_id === f.league_id, `fixture ${f.id} home club in league`);
  check(clubById.get(f.away_club_id)?.league_id === f.league_id, `fixture ${f.id} away club in league`);
  check(ISO_DT.test(f.kickoff), `fixture ${f.id} kickoff format`);
  const finished = Date.parse(f.kickoff) < REF_MS;
  check(f.status === (finished ? 'finished' : 'scheduled'), `fixture ${f.id} status vs kickoff`);
  if (finished) check(isInt(f.home_goals) && isInt(f.away_goals) && f.home_goals! >= 0 && f.away_goals! >= 0, `fixture ${f.id} score`);
  else check(f.home_goals === null && f.away_goals === null, `fixture ${f.id} null goals`);
  if (f.matchday === 1 && f.league_id === 1 && !prevKick) prevKick = f.kickoff;
}
check(prevKick.startsWith('2026-08-1'), 'season starts mid-August 2026');

section('transfer listings');
idsOk(listings, 'transfer_listings');
check(listings.length === 30, '30 listings');
check(new Set(listings.map((l) => l.player_id)).size === listings.length, 'listed players unique');
for (const l of listings) {
  check(playerById.has(l.player_id), `listing ${l.id} player`);
  check(l.status === 'open', `listing ${l.id} status`);
  check(isInt(l.asking_price) && l.asking_price > 0, `listing ${l.id} price`);
  check(ISO_DT.test(l.created_at), `listing ${l.id} created_at`);
  if (l.seller_manager_id !== null) {
    const m = managerById.get(l.seller_manager_id);
    check(m && m.role === 'manager', `listing ${l.id} seller is a manager`);
    const sq = squads.find((s) => s.manager_id === l.seller_manager_id);
    check(sq?.player_ids.includes(l.player_id), `listing ${l.id} player is in the seller's squad`);
  }
}

section('predictions');
idsOk(predictions, 'predictions');
{
  const fixtureById = new Map(fixtures.map((f) => [f.id, f]));
  const anchorMs = Date.parse(meta.season_anchor);
  const pairs = new Set<string>();
  for (const p of predictions) {
    const m = managerById.get(p.manager_id);
    const f = fixtureById.get(p.fixture_id);
    check(m && m.role === 'manager', `prediction ${p.id} manager is a (non-admin) manager`);
    check(f, `prediction ${p.id} fixture exists`);
    const key = `${p.manager_id}-${p.fixture_id}`;
    check(!pairs.has(key), `prediction ${p.id}: one prediction per manager and fixture`);
    pairs.add(key);
    for (const g of [p.home_goals, p.away_goals]) check(isInt(g) && g >= 0 && g <= 20, `prediction ${p.id} goals 0..20`);
    check(ISO_DT.test(p.created_at), `prediction ${p.id} created_at format`);
    if (f) check(Date.parse(p.created_at) < Date.parse(f.kickoff), `prediction ${p.id} made before kickoff`);
    check(Date.parse(p.created_at) < anchorMs, `prediction ${p.id} made before the season anchor`);
  }
  for (const m of managers.filter((x) => x.role === 'manager')) {
    check(
      predictions.some((p) => p.manager_id === m.id && fixtureById.get(p.fixture_id)?.status === 'finished'),
      `manager ${m.id} has predictions on finished fixtures`,
    );
  }
  check(
    predictions.some((p) => fixtureById.get(p.fixture_id)?.status === 'scheduled'),
    'some predictions are on upcoming fixtures',
  );
}

section('meta');
const expected: Record<string, number> = {
  leagues: leagues.length,
  clubs: clubs.length,
  players: players.length,
  managers: managers.length,
  squads: squads.length,
  scouting_notes: notes.length,
  fixtures: fixtures.length,
  fixtures_finished: fixtures.filter((f) => f.status === 'finished').length,
  transfer_listings: listings.length,
  predictions: predictions.length,
  badges: badgeFiles.length,
};
for (const [k, v] of Object.entries(expected)) check(meta.counts[k] === v, `meta.counts.${k} = ${v}`);
check(meta.prng_seed === 2026, 'meta.prng_seed');
check(
  ISO_DT.test(meta.season_anchor) && Date.parse(meta.season_anchor) >= REF_MS && Date.parse(meta.season_anchor) < REF_MS + 86_400_000,
  'meta.season_anchor is an ISO instant on the reference date',
);

section('determinism');
function treeHash(root: string): string {
  const h = createHash('sha256');
  for (const dir of ['data', 'badges']) {
    for (const f of readdirSync(join(root, dir)).sort()) {
      h.update(`${dir}/${f}\0`);
      h.update(readFileSync(join(root, dir, f)));
      h.update('\0');
    }
  }
  return h.digest('hex');
}
const committed = treeHash(PKG);
const tmpA = mkdtempSync(join(tmpdir(), 'redcard-seed-a-'));
const tmpB = mkdtempSync(join(tmpdir(), 'redcard-seed-b-'));
try {
  const gen = join(PKG, 'src', 'generate.ts');
  execFileSync(process.execPath, [gen, '--out', tmpA], { stdio: 'ignore' });
  execFileSync(process.execPath, [gen, '--out', tmpB], { stdio: 'ignore' });
  const a = treeHash(tmpA);
  const b = treeHash(tmpB);
  check(a === b, `two fresh runs differ (${a} vs ${b})`);
  check(a === committed, `committed data differs from a fresh run (${committed} vs ${a}); run "npm run generate"`);
  console.log(`  sha256(data+badges) = ${committed}`);
} finally {
  rmSync(tmpA, { recursive: true, force: true });
  rmSync(tmpB, { recursive: true, force: true });
}

console.log(
  `\n${failures === 0 ? 'OK' : 'FAILED'}: ${checks - failures}/${checks} checks passed` +
    ` (${leagues.length} leagues, ${clubs.length} clubs, ${players.length} players, ${managers.length} managers,` +
    ` ${squads.length} squads, ${notes.length} notes, ${fixtures.length} fixtures, ${listings.length} listings,` +
    ` ${predictions.length} predictions)`,
);
process.exit(failures === 0 ? 0 : 1);
