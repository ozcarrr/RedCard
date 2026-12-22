# @redcard/seed

Bundled seed data for **RedCard! — Deliberately Vulnerable Football App**.
It is generated offline and deterministically, and the output is committed, so the
app works with no network access and no football API keys.

> RedCard! is intentionally insecure. Keep it on localhost and never put real
> data in it. This package only contains data. Security challenges are planted
> elsewhere in the app, not here.

## What's inside

| Path | Content |
|---|---|
| `data/leagues.json` | English Premier League and Primera División (Spain), season 2026/27 |
| `data/clubs.json` | 40 **real** clubs (20 + 20). Only public facts: name, short name, city, stadium, founding year |
| `data/players.json` | 960 **fictional** players (24 per club) with ratings, market value and EN/ES bios |
| `data/managers.json` | 12 **fictional** app users: 1 admin + 11 managers (plaintext passwords; the admin's is generated per install, see below) |
| `data/squads.json` | One fantasy squad (15 players) per manager. About half are private |
| `data/scouting_notes.json` | 3–6 scouting notes per manager, mostly private, in the manager's language |
| `data/fixtures.json` | 760 fixtures: double round-robin, 38 matchdays per league |
| `data/transfer_listings.json` | 30 open transfer listings |
| `data/predictions.json` | Match predictions by the 11 managers on finished fixtures and on the week after the reference date (points are computed by the loader) |
| `data/meta.json` | Generator version, PRNG seed, reference date, season anchor, source files, counts |
| `badges/<club-slug>.svg` | 40 original, generic SVG badges (colours + initials) |
| `sources/` | The curated openfootball snapshot and its provenance ([sources/README.md](sources/README.md)) |

## Legal / data provenance

- **Club facts** (name, short name, city, stadium, founding year) come from
  [openfootball](https://github.com/openfootball), which is public domain (CC0 1.0).
  Missing facts are left `null`; nothing is invented. Some stadium names are
  outdated in openfootball and are kept as-is (see `sources/README.md`).
- **Everything about people is fictional**: players, managers, bios, scouting
  notes, usernames. Names are random first-name + surname combinations, checked
  against a denylist of ~370 famous real footballers (`src/lib/denylist.ts`), so the
  seed never uses a well-known real name. Emails use the reserved-style
  `redcard.local` domain.
- **Badges are original** generic designs. No real crest or logo was downloaded,
  traced or reproduced. Club colours are **not** the real ones: they are picked
  from a neutral palette by the seeded PRNG.
- Club strengths, ratings, results and market values are random and
  do not reflect real-world performance.
- Club names may be trademarks of their owners. They are used here only to
  identify the clubs. RedCard! is not affiliated with any club or league.

Because the data contains no personal data, it is safe to send to a free-tier
LLM (the AI-scout features read bios and notes).

## Regenerate

```bash
npm run generate -w @redcard/seed      # or: node packages/seed/src/generate.ts
npm run validate -w @redcard/seed      # integrity + determinism self-check
npm run curate -w @redcard/seed        # only if sources/openfootball/* changed
```

Node ≥ 24 runs the TypeScript directly (native type stripping). The package has
**zero dependencies**. Output is byte-identical on every run: fixed seed
(`mulberry32`, seed `2026`, one derived stream per section), no `Math.random`,
no `Intl`/locale-dependent formatting, and all dates in UTC. The "current date"
of the dataset is fixed at **2026-12-20** (`meta.reference_date`). Fixtures that
kick off before it are `finished`, and later ones are `scheduled`. That date
falls in the middle of matchday 19. `meta.season_anchor` (`2026-12-20T12:00:00Z`)
is the instant the app's season clock maps the install moment to (see
`apps/api/src/lib/season-clock.ts`).

`node src/generate.ts --out <dir>` writes to another directory (used by
`validate.ts` for the determinism check).

## Schema

All ids are integers starting at 1, contiguous, in file order. Keys are snake_case.

```ts
leagues:  { id, slug, name, country, season: "2026/27", source_url }
clubs:    { id, slug, name, short_name, league_id, city: string|null, stadium: string|null,
            founded: number|null, colors: { primary: "#RRGGBB", secondary: "#RRGGBB" },
            badge: "badges/<slug>.svg" }
players:  { id, club_id, first_name, last_name, display_name, position: "GK"|"DF"|"MF"|"FW",
            nationality: ISO 3166-1 alpha-2, date_of_birth: "YYYY-MM-DD" (age 17–37 on 2026-12-20),
            shirt_number (unique per club), ratings: { pace, shooting, passing, dribbling,
            defending, physical, overall } (1–99), market_value: integer EUR,
            bio: { en, es } (plain text, 2–3 sentences) }
managers: { id, username, email, display_name, role: "admin"|"manager", password (PLAINTEXT, null for the admin),
            budget: integer EUR, favourite_club_id, locale: "en"|"es", bio }
squads:   { id, manager_id, name, formation, is_private, player_ids: number[15] }
scouting_notes:    { id, manager_id, player_id, title, body, visibility: "private"|"public",
                     created_at: ISO 8601 UTC }
fixtures:          { id, league_id, matchday 1–38, kickoff: ISO 8601 UTC, home_club_id, away_club_id,
                     status: "finished"|"scheduled", home_goals: number|null, away_goals: number|null }
transfer_listings: { id, player_id, seller_manager_id: number|null (null = the club sells),
                     asking_price: integer EUR, status: "open", created_at: ISO 8601 UTC }
predictions:       { id, manager_id (role "manager"), fixture_id, home_goals 0–20, away_goals 0–20,
                     created_at: ISO 8601 UTC (before kickoff and before meta.season_anchor) }
                     one per manager and fixture
```

Notes for loaders:

- `managers[].password` is **plaintext on purpose**. The backend decides whether
  and how to hash it. About half the managers use very common passwords (future
  credential challenges). The admin's `password` is **`null`**: it is not
  committed, so the repo doesn't give away the admin login. The loader
  (`apps/api/src/db/load-seed.ts`) uses `REDCARD_ADMIN_PASSWORD` if set,
  otherwise it generates a random one per install and prints a one-line notice
  (the password itself only with `REDCARD_PRINT_ADMIN_PASSWORD=1`).
- Players have one of four broad `position` values. Bios mention a finer role
  (e.g. "full-back", "winger"), which is not a separate field.
- `nationality` `GB` is used for English players, since ISO 3166-1 has no code for England.
- `display_name` differs from `first_name + " " + last_name` for Spanish
  players with two surnames (e.g. `last_name: "García Molina"`, display `"Pablo García"`).
- A player can appear in several managers' fantasy squads. A listing with a
  `seller_manager_id` always refers to a player in that manager's squad.
- Badge paths are relative to this package's root (`packages/seed/`).
