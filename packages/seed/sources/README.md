# Seed sources: openfootball snapshot

This folder holds the only external input of the seed generator: a small,
curated snapshot of [openfootball](https://github.com/openfootball) data.

- **Retrieved:** 2026-12-20
- **License:** openfootball dedicates its data to the public domain under
  [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)
  ("use as you please with no restrictions"). Copies of the licence are in
  `openfootball/football.json/LICENSE.md` and `openfootball/clubs/LICENSE.md`.
  CC0 waives copyright and database rights only. It does **not** grant any
  trademark rights (CC0 §4a): club names are used here only as plain facts
  (nominative use). RedCard! is not affiliated with or endorsed by any club,
  league or openfootball.

## Files

| Snapshot file | Upstream (pinned commit) | Used for |
|---|---|---|
| `openfootball/football.json/2026-27/en.1.json` | [openfootball/football.json @ e674442](https://github.com/openfootball/football.json/blob/e6744429ee395bc86f247348c6184bb08d4eb361/2026-27/en.1.json) | The 20 Premier League 2026/27 club names |
| `openfootball/football.json/2026-27/es.1.json` | [openfootball/football.json @ e674442](https://github.com/openfootball/football.json/blob/e6744429ee395bc86f247348c6184bb08d4eb361/2026-27/es.1.json) | The 20 Primera División 2026/27 club names |
| `openfootball/clubs/europe/england/eng.clubs.txt` | [openfootball/clubs @ ae38002](https://github.com/openfootball/clubs/blob/ae3800227c449447b3a337fc0aac79a8f02f4c8b/europe/england/eng.clubs.txt) | English clubs: founding year, stadium, city, aliases |
| `openfootball/clubs/europe/spain/es.clubs.txt` | [openfootball/clubs @ ae38002](https://github.com/openfootball/clubs/blob/ae3800227c449447b3a337fc0aac79a8f02f4c8b/europe/spain/es.clubs.txt) | Spanish clubs: city, aliases (founding year rarely present) |
| `openfootball/clubs/europe/spain/es.stadiums.txt` | [openfootball/clubs @ ae38002](https://github.com/openfootball/clubs/blob/ae3800227c449447b3a337fc0aac79a8f02f4c8b/europe/spain/es.stadiums.txt) | Spanish stadiums, linked to a club by the file's own `# <club>` comment |
| `clubs.curated.json` | produced locally by `npm run curate -w @redcard/seed` | The **only** file `generate.ts` reads. Every club fact carries a `sources` pointer (`file#Lline`). |

The raw files are kept unmodified for provenance. The season files also contain
openfootball's fixture list and early-season results. The generator does **not**
use them: RedCard! fixtures and scores are generated (circle method plus seeded
random scores). Only the club list is taken from the season files.

**Not imported, on purpose:** no openfootball squad/roster/player files, no
people of any kind, and no crests or logos. Every person in the seed is
fictional, and every badge is an original generic SVG.

## Curation rules (`src/curate.ts`)

- `name`: exactly as written in the season file (e.g. `Real Sociedad de Fútbol`).
- `short_name`: a hand-picked common name. It **must** be one of openfootball's
  own names/aliases for the club, and the script fails otherwise.
- `founded`, `stadium`, `city`: copied from the matching club entry. If
  openfootball has no value, it stays **`null`**. Nothing is filled in from
  memory or other sources.
- `city` drops openfootball's district/region suffixes (`London (Fulham)` → `London`).
- Demolished stadiums (`(-2017)`) are skipped.

## Known gaps and stale values (as of this snapshot)

- **Null facts (37):** founding year for 6 English clubs (Brentford, Brighton,
  Coventry City, Ipswich Town, Leeds United, Nottingham Forest) and 19 Spanish
  clubs (all but Racing Santander). Stadium for 12 Spanish clubs (Athletic Club,
  Osasuna, Alavés, Elche, Málaga, Celta Vigo, Deportivo La Coruña,
  Rayo Vallecano, Racing Santander, Real Sociedad, Sevilla, Villarreal).
- **Stadium names openfootball has not updated** (these are copied as-is, not
  corrected): Tottenham Hotspur → `White Hart Lane`, Everton → `Goodison Park`,
  Brentford → `Griffin Park`, Coventry City → `Ricoh Arena`, Hull City →
  `KC Stadium`, Espanyol → `Estadi Olímpic Lluís Companys`.
- **City quirks** copied from openfootball: Brighton → `Falmer`,
  Nottingham Forest → `West Bridgford`, Getafe → `Madrid`.

To refresh: download newer versions of the same files into this folder, update
the commit hashes in `src/curate.ts` and this README, then run
`npm run curate -w @redcard/seed && npm run generate -w @redcard/seed && npm run validate -w @redcard/seed`.
