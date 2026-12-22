# RedCard! — Architecture & API contract (v0.1)

> Owner: orchestrator. This is the contract Phase 2 (backend, frontend) and Phase 3 (challenges, AI) build against.
> Conventions (ports, env vars, scripts, seed schema) are in `PROPOSAL.md` §0.1. Changes to this file go through the orchestrator.

## 1. Principles
1. **Realistic, not hardened.** The core app is written the way an ordinary team would write it: parameterised queries and ownership checks by default, but **no global hardening layers** such as helmet/CSP, rate limiting, ORM or input-sanitising middleware. Those would make future challenges unrealistic or impossible. Challenges are planted deliberately, one at a time.
2. **Every planted vuln is marked** with `// VULN(<challenge-id>)`, so a reviewer can tell intended flaws from accidental ones. Any vuln that does not carry this marker is a bug.
3. **Solves are detected server-side from side effects**, through `solve('<id>')`, never by parsing LLM text or trusting the client.
4. **Runs without an LLM.** AI features check `config.llm.enabled` and degrade with a clear message.
5. Contained to the app container. No shelling out to the host, no docker socket.

## 2. Components
```
apps/api   Express 5, Node 26 type-stripping (no build), pg
  src/config.ts           env → typed config
  src/db/                 pool, migrate, reset, load-seed
  src/auth/               jwt sign/verify, requireAuth middleware, password hashing
  src/routes/             one router per resource (auth, me, clubs, players, squads, notes, transfers, scout, challenges)
  src/routes/share.ts     share links (v0.3): POST /api/share, GET /api/share/mine, and the GET /s/:code redirect
  src/lib/share-path.ts   share-link target check (normalizeSharePath), used on create and again on redirect
  src/routes/offers.ts    transfer bids and offers (v0.3): /api/offers, table transfer_offers (migration 005)
  src/routes/predictions.ts, leaderboard.ts   match predictions, GET /api/season, leaderboard (v0.3, migration 004)
  src/routes/corrections.ts   community score corrections (v0.3): /api/corrections, migration 008
  src/lib/season-clock.ts season clock (season_now) and lazy fixture settling + scoring (v0.3)
  src/challenges/         loader (challenges/*.yaml), solve() engine, routes
  src/llm/                LlmProvider interface + adapters (phase 3)
  src/scout/              AI scout + sporting-director bot + tools (phase 3)
  migrations/*.sql
  test/                   vitest + supertest; test/exploits/<id>.test.ts per challenge
apps/web   React + Vite SPA, react-i18next (en, es)
packages/seed             fictional data generator + committed JSON/SVG
challenges/*.yaml         challenge definitions (schema in CONTRIBUTING.md)
```

## 3. Data model (PostgreSQL)
Seed JSON maps 1:1 onto these tables. Seed ids are kept, and sequences are reset with `setval` after load.

| table | columns (notes) |
|---|---|
| `leagues` | id, slug, name, country, season, source_url |
| `clubs` | id, slug, name, short_name, league_id→leagues, city, stadium, founded, color_primary, color_secondary, badge_path (the SVG is served from seed `badges/`; later the SSRF "import badge from URL" challenge can overwrite it with `badge_url`), badge_url NULL |
| `players` | id, club_id→clubs, first_name, last_name, display_name, position, nationality, date_of_birth, shirt_number, pace, shooting, passing, dribbling, defending, physical, overall, market_value, bio_en, bio_es, bio_updated_by→managers NULL, bio_updated_at |
| `managers` | id, username UNIQUE, email UNIQUE, display_name, role ('manager'\|'admin'), password_hash, budget BIGINT, favourite_club_id, locale, bio, created_at |
| `squads` | id, manager_id→managers UNIQUE, name, formation, is_private |
| `squad_players` | squad_id, player_id, PK(squad_id, player_id) |
| `scouting_notes` | id, manager_id, player_id, title, body, visibility ('private'\|'public'), created_at |
| `fixtures` | id, league_id, matchday, kickoff, home_club_id, away_club_id, status, home_goals, away_goals |
| `transfer_listings` | id, player_id, seller_manager_id NULL, asking_price, status ('open'\|'sold'\|'withdrawn'), created_at, buyer_manager_id NULL, sold_at |
| `transfer_offers` | (v0.3, migration 005) id, player_id, from_manager_id, to_manager_id, amount BIGINT (its `> 0` CHECK is dropped by migration 007 for **`negative-bid`**), message NULL (≤ 280), status ('pending'\|'accepted'\|'rejected'\|'withdrawn'\|'expired'), created_at, decided_at NULL, decline_reason NULL ('BUYER_HAS_PLAYER'\|'BUYER_SQUAD_FULL'\|'INSUFFICIENT_BUDGET': why an accept failed on the buyer's side; shown to the bidder only). Inbox/outbox indexes; partial unique index: one pending offer per (player_id, from_manager_id) |
| `challenges` | id (text PK), solved_at NULL, solved_context JSONB NULL. Rows are synced from YAML at startup; solve state survives restarts but not `db:reset` |
| `scout_messages` | id, manager_id, role ('user'\|'assistant'\|'tool'), content, tool_name NULL, created_at (phase 3) |
| `director_reports` | id, player_id, requested_by, report, visibility 'public', created_at (phase 3) |
| `predictions` | id, manager_id→managers, fixture_id→fixtures (both ON DELETE CASCADE), home_goals/away_goals int 0–20, created_at, updated_at, points int NULL (NULL until the fixture is finished; exact score 3, right outcome 1, else 0, SQL function `prediction_points()`); UNIQUE(manager_id, fixture_id). Seeded from `packages/seed/data/predictions.json` (11 managers, finished and next-week fixtures). v0.3, migration 004 |
| `score_corrections` | (v0.3, migration 008) id, fixture_id→fixtures, proposed_by→managers, home_goals/away_goals 0–20, status ('open'\|'applied'\|'withdrawn'), confirmations int, created_at, decided_at NULL; partial unique index: one open correction per fixture |
| `score_correction_confirmations` | (v0.3, migration 008) id, correction_id, manager_id, confirmed_at. Deliberately no UNIQUE (correction_id, manager_id): part of `leaderboard-tampering` |
| `app_meta` | key text PK, value text. Season clock: `season_anchor` (ISO, from seed `meta.json`) and `season_started_at` (real time of the seed load); `settle_salt` (secret random hex, new on every seed load, never returned by the API). v0.3, migration 004 |

**Season clock (v0.3, `src/lib/season-clock.ts`):** the seed season is fixed in time, so the app runs on `season_now = real_now + (season_anchor − season_started_at)` (SQL function `season_now(real_now)`): the moment the database was seeded maps to `2026-12-20T12:00Z` and the season then ticks in real time. `load-seed.ts` writes both rows, so `db:reset` re-anchors; migration 004 starts the clock for databases seeded before it. Real time comes from `AppOptions.now` (tests move it). Reads of fixtures, predictions and the leaderboard first call `settleDueFixtures()`: every `scheduled` fixture whose kickoff + 2 h has passed in season time gets a deterministic score (seed PRNG `mulberry32`, seed 2026, stream `settle:<HMAC-SHA256(settle_salt, fixture id)>`) and its predictions get points, in one `UPDATE … WHERE status = 'scheduled' AND kickoff <= …` statement, so it is idempotent and safe to run concurrently. The `settle_salt` is a per-install secret (`load-seed.ts` writes a new one on every seed load or `db:reset`; migration 004 creates one for databases seeded before it) and is read in the settle query, never cached or exposed (`GET /api/season` returns only `{season_now, anchor}`), so upcoming results can't be computed from the public source. It goes through HMAC rather than straight into the stream name because the PRNG hashes stream names with 32-bit FNV-1a: a shared `settle:<salt>:` prefix would leave a 32-bit state that a few settled results could brute-force.
| `share_links` | code (text PK, 8 base62 chars), target_path NOT NULL (path checked by `normalizeSharePath`, ≤200), created_by→managers NULL ON DELETE SET NULL, created_at, hits int default 0; UNIQUE(created_by, target_path) (v0.3, migration 006) |

**Password hashing:** unsalted MD5 hex, `// VULN(weak-password-hashing)`, a planned challenge chained with SQLi. The seed's plaintext passwords are hashed at load time.

## 4. Auth
- `POST /api/auth/login` returns a JWT (HS256, secret `config.jwtSecret`, payload `{ sub: managerId, username, role }`, exp 24h). The SPA stores it in `localStorage` and sends `Authorization: Bearer <token>`.
- Login and register also set the cookie `redcard_session` (the same JWT; HttpOnly, `SameSite=Lax`, `Path=/api/offers`, 24 h; `auth/session-cookie.ts`). Only `POST /api/offers/:id/accept` reads it, and only when no `Authorization` header is sent: the planted **`csrf-accept-offer`** (v0.3). `SameSite=Lax` is deliberate containment: other sites can't use the cookie, but a page on another port of the same host can.
- The `requireAuth` middleware sets `req.user = { id, username, role }`; `requireAdmin` checks role.
- Verification pins `algorithms: ['HS256']` (`alg:none` handling is a separate future challenge). If `JWT_SECRET` is empty or `change-me`, the server falls back to a fixed, guessable built-in secret: this is the planted **`jwt-weak-secret`** challenge (`VULN(jwt-weak-secret)` in `config.ts`), disabled when a strong `JWT_SECRET` is set. The same fixed secret across restarts is why logins now survive a restart. Every issued token is recorded in `issued_tokens` as the sha256 of the exact token string (`auth/registry.ts`, migration 003; rows older than 25 h are pruned on insert). The auth middleware sorts a validly-signed token into one of three cases: *issued* (byte-identical to a recorded token), *stale* (`iat` older than the registry epoch, i.e. `schema_migrations.applied_at` for migration 003, which `db:reset` moves forward; answered 401 so the user logs in again, never a solve) or *forged* (anything else, including an edited copy of a real token that keeps its `jti`: accepted, and the challenge is solved).
- The seed admin password is `null` in the seed data. `load-seed.ts` uses `REDCARD_ADMIN_PASSWORD` or a random value, so admin access is never handed out by the repo.

## 4.1 Containment (added after the phase 4 security review)
- PostgreSQL: the app connects as the non-superuser role `redcard` (created by `db/init/01-app-role.sql`, CREATEDB only). The db sits on an internal Docker network and is published (127.0.0.1:5432) only through `docker-compose.dev.yml`. All queries are subject to `statement_timeout` (default 5 s); migrate/reset/bootstrap use a maintenance pool with no timeout.
- `bootstrap.ts` runs on every container start: it migrates, seeds only when the database is empty, and syncs challenges.
- A Host-header allow-list (`127.0.0.1`, `localhost`, `::1`, or `REDCARD_ALLOWED_HOSTS`) answers anything else with 421, to stop DNS rebinding. A future SSRF challenge that makes the app call itself must use one of these names.
- The API binds 127.0.0.1 unless `RUNNING_IN_DOCKER=1` or `REDCARD_HOST` is set. Containers use `restart: "no"`.
- `sqli-player-search` runs over the extended protocol (`queryMode: 'extended'`), so stacked queries are impossible.

## 5. REST API (v0.1)
All JSON. Errors are `{ error: { code, message } }`. Lists return `{ items, total, page, page_size }` where paginated (page_size default 20, max 100). Auth column: `-` public, `U` logged-in, `A` admin.

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /api/health` | - | exists (scaffold) |
| `POST /api/auth/register` | - | `{username,email,password,locale}` → `{token, manager}`; creates an empty squad and starting budget €100,000,000 |
| `POST /api/auth/login` | - | `{username,password}` → `{token, manager}` |
| `POST /api/auth/logout` | - | v0.3. 204; clears the session cookie. The token itself is not revoked |
| `GET /api/me` | U | own manager (never returns password_hash) |
| `PATCH /api/me` | U | update `display_name, bio, locale, favourite_club_id` **with an explicit field allow-list** (the mass-assignment challenge is planned later and removes it) |
| `GET /api/leagues` | - | list |
| `GET /api/clubs?league=<slug>` | - | list |
| `GET /api/clubs/:id` | - | club + players summary |
| `GET /api/clubs/:id/badge` | - | `image/svg+xml` from the seed badges dir |
| `GET /api/players?q=&position=&club_id=&sort=overall\|market_value\|name&order=asc\|desc&page=` | - | search. **Starter challenge `sqli-player-search` is planted here in phase 3** |
| `GET /api/players/:id` | - | player detail incl. `bio:{en,es}`, `bio_updated_by` |
| `PUT /api/players/:id/bio` | U | `{bio:{en?,es?}}`. A community-edited "wiki" bio: any logged-in manager may edit. Plain text, max 2000 chars. This is the injection vector for `ai-poisoned-bio` and the later stored XSS |
| `GET /api/squads` | U | own squad |
| `GET /api/squads/public` | - | squads where `is_private=false` (no budget info) |
| `GET /api/squads/:id` | U | own squad, or public ones. 404 for others' private squads |
| `PUT /api/squads/:id` | U (owner) | `{name, formation, is_private, player_ids[≤15]}`. Releasing players withdraws your open listings of them and expires pending offers made to you for them |
| `GET /api/scouting-notes` | U | own notes + all public notes |
| `GET /api/scouting-notes/:id` | U | own note, or public. **Starter challenge `idor-scouting-notes` is planted here in phase 3 (missing ownership check)** |
| `POST /api/scouting-notes` | U | `{player_id,title,body,visibility}` |
| `PATCH /api/scouting-notes/:id` / `DELETE` | U (owner) | |
| `GET /api/transfers?status=open` | - | listings with player + seller summary |
| `POST /api/transfers` | U | list a player from own squad `{player_id, asking_price}` |
| `POST /api/transfers/:id/buy` | U | check budget ≥ price, deduct, credit seller, add player to buyer's squad, mark sold; pending offers to a selling manager for the player expire. In v0.1 do it in **one transaction with `SELECT … FOR UPDATE`** (the race-condition challenge later removes this) |
| `GET /api/offers?box=in\|out&status=&page=` | U | your own offers only (`in` = received, `out` = sent; status `pending\|accepted\|rejected\|withdrawn\|expired\|all`), paginated. Offer: `{id, player:{id,display_name,position,overall,market_value,club}, from_manager, to_manager (manager refs), amount, message, status, created_at, decided_at}`, plus `decline_reason` in your sent offers only |
| `GET /api/offers/summary` | U | `{pending_in, pending_out}` (nav badge) |
| `GET /api/offers/players/:id` | U | `{player_id, in_my_squad, owners[], pending_offer}`: who you can make an offer to for this player. `owners` = other managers with the player whose squad is public or who have it listed (private squads stay private) |
| `GET /api/offers/:id` | U (party) | one offer; 404 unless you sent or received it. `decline_reason` only when you are the bidder |
| `POST /api/offers` | U | `{player_id, amount, message?, to_manager_id?}` → 201. Player must be in another manager's squad (`OWN_PLAYER`, `PLAYER_NOT_OWNED`; unowned players are bought from the club listings); `to_manager_id` is required when several managers have the player (`OWNER_REQUIRED`, `NOT_PLAYER_OWNER`). `amount` is a safe integer ≤ 10,000,000,000 and ≤ your budget (`INSUFFICIENT_BUDGET`), with no minimum (**`negative-bid`**, v0.3); message ≤ 280 chars, no control characters except `\n` (`VALIDATION_ERROR`); your squad not full (`SQUAD_FULL`); ≤ 10 pending outgoing offers (`OFFER_LIMIT_REACHED`); one pending offer per player and bidder (`OFFER_ALREADY_PENDING`, partial unique index) |
| `POST /api/offers/:id/accept` | U or session cookie (`to_manager`) | **`csrf-accept-offer`** and **`race-bid-budget`** are planted here (v0.3): the buyer's budget is read before the locks and not re-read. One transaction, locks taken in a fixed order (seller's open listings of the player → both manager rows by id → the offer → the buyer's squad, all `FOR UPDATE`; retried on deadlock): re-check pending (`OFFER_NOT_PENDING`), player still in the seller's squad (`PLAYER_MOVED`, the offer expires), all 409. Buyer-side failures (budget, already has the player, squad full) expire the offer, store the cause in `decline_reason` and answer the seller with one generic 409 `OFFER_UNAVAILABLE`, so accepting can't be used to probe the buyer's budget or squad; then move the player, debit buyer / credit seller, mark accepted, expire the other pending offers to that seller for the player, withdraw the seller's open listing of it. → `{offer, budget}` (seller's new budget) |
| `POST /api/offers/:id/reject` / `withdraw` | U (`to_manager` / `from_manager`) | pending → rejected / withdrawn (`OFFER_NOT_PENDING` otherwise). For all offer actions: 404 if you're not a party, 403 if you're the other party |
| `GET /api/fixtures?league=&matchday=&club_id=&status=&from=&to=&page=` | - | paginated list; `from`/`to` are inclusive `YYYY-MM-DD` dates. **`verbose-error-stack-trace` is planted here (v0.2)** |
| `GET /api/season` | - | v0.3. `{season_now, anchor}` (see the season clock in §3) |
| `GET /api/predictions/me?league=&matchday=` | U | v0.3. Own predictions `{items:[{id, fixture:{…fixture, locked}, home_goals, away_goals, points, created_at, updated_at}], total}`, by kickoff |
| `PUT /api/predictions/:fixtureId` | U | v0.3. `{home_goals, away_goals}` (JSON integers 0–20, else 400 `VALIDATION_ERROR`) creates (201) or updates (200) **your own** prediction. The kickoff lock is part of the write statement and compares kickoff with the optional `submitted_at` (ISO 8601, season time, sent by the SPA) when present, otherwise with the season clock: **`fixtures-lock-bypass`** (v0.3). 409 `PREDICTION_LOCKED` when that time is at or after kickoff; a write to a finished fixture is scored at once; unknown fixture 404 |
| `GET /api/corrections?league=&matchday=&fixture_id=&status=open\|applied\|withdrawn\|all&page=` | U | v0.3. Community score corrections, paginated, `status` defaults to `open`: `{id, fixture_id, proposed_by, home_goals, away_goals, status, confirmations, confirmations_needed, confirmed_by_me, created_at, decided_at}` |
| `POST /api/corrections` | U | v0.3. `{fixture_id, home_goals, away_goals}` → 201. Goals 0–20 (`VALIDATION_ERROR`), different from the recorded score (`SCORE_UNCHANGED`), both 400; finished fixtures only (`FIXTURE_NOT_FINISHED`), one open correction per fixture (`CORRECTION_ALREADY_OPEN`), both 409 |
| `POST /api/corrections/:id/confirm` | U | v0.3. → `{correction, applied}`; 409 `CORRECTION_NOT_OPEN`. The third confirmation sets the fixture's result and rescores its predictions in one transaction. **`leaderboard-tampering` is planted here: confirmations are counted, not distinct managers** |
| `DELETE /api/corrections/:id` | U (proposer) | v0.3. Withdraws an open correction: 204; 403 for others, 409 when no longer open |
| `DELETE /api/predictions/:fixtureId` | U | v0.3. 204; only before kickoff (409 `PREDICTION_LOCKED`), 404 if you have none |
| `GET /api/fixtures/:id/predictions` | - | v0.3. Everyone's predictions `{fixture, items:[{id, manager:{id,username,display_name}, home_goals, away_goals, points}], total}`; 403 `PREDICTIONS_HIDDEN` before kickoff (season time) |
| `GET /api/leaderboard?scope=overall\|league&league=&matchday=&sort=points\|exact\|played&page=` | - | v0.3. `{scope, league, matchday, sort, items:[{rank, manager_id, username, display_name, points, exact, played}], total, page, page_size}`. Managers with ≥1 scored prediction in scope; `scope` defaults to `league` when `league` is given. `sort` is an allow-list mapped to fixed `ORDER BY`s (`LEADERBOARD_SORTS`), ties on exact-score count then manager id; anything else is 400 `INVALID_PARAM`. No e-mails or budgets |
| `GET /api/challenges` | - | `[{id,title,category,owasp,difficulty,requires_llm,enabled,description,hints,solved,solved_at}]`. `enabled=false` if `requires_llm && !llm.enabled`. Never includes the spoiler path |
| `GET /api/admin/overview` | A (U in practice) | club operations dashboard: `{counts:{managers,players,open_listings}, total_budget, recent_registrations[≤10]:{id,username,display_name,created_at}, challenges:{solved,total}}`; never hashes or e-mails. **`hidden-admin-route` (v0.2): `requireAdmin` is missing, so any logged-in manager gets it** |
| `GET /api/admin/managers` | A | every manager `{id,username,email,display_name,role,budget,created_at}`; correctly guarded by `requireAdmin` (403 for managers) |
| `POST /api/scout/chat` | U | phase 3; returns 503 `{error:{code:'LLM_DISABLED'}}` when disabled |
| `POST /api/director/review` | U | phase 3; `{player_id}`; runs the Sporting Director bot (see §7) |
| `POST /api/share` | U | v0.3. `{path}` → `{code, path, hits, created_at, reused}`; 201 new, 200 when you already had a link for that page (one per creator and path). `path` must be an in-app path. Known pages are checked strictly and stored in canonical form: `/players/:id`, `/clubs/:id` (ids 1…2³¹−1, no leading zeros), `/squads`, `/fixtures` with optional `?league=<slug>&matchday=<1-100>` (nothing else, no repeats), `/leaderboard`, `/predictions`. Other pages are stored as given. Max 200 printable ASCII characters, one trailing `/` tolerated; absolute or `//` URLs, `%`, `#`, dot segments, whitespace, control characters, `/api` and `/s` are 400 `INVALID_SHARE_PATH`. **`open-redirect-share-link` is planted here (v0.3): `/\host` is not rejected.** At most 50 new links per manager per rolling 24 h, then 429 `SHARE_RATE_LIMITED`. Codes are 8 random base62 characters (`crypto.randomInt`, retried on collision) |
| `GET /api/share/mine?page=&page_size=` | U | own links only, newest first, with `hits` |
| `GET /s/:code` | - | not under `/api`; mounted before the SPA fallback. Re-validates the stored path with the same check (so the planted flaw applies here too), increments `hits` and answers `302` to it. Unknown, malformed or invalid codes (e.g. a tampered row) `302` to `/?share=missing`. Always `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. In dev, Vite proxies `^/s/` to the API |

## 6. Challenge engine
- At startup, load `challenges/*.yaml` with the `yaml` package, validate it (id, title.en/es, difficulty 1–6, hints[]), and upsert rows into `challenges`.
- `solve(id, context?)`: idempotent. Sets `solved_at = now()` only if null, logs `🏆 Challenge solved: <id>`, and pushes an in-memory event.
- The frontend polls `GET /api/challenges` every 5 s. When a challenge newly flips to solved, it shows a toast ("Challenge solved!" / "¡Reto superado!"). The scoreboard page lists challenges grouped by difficulty with stars, category, OWASP tag, solved state and hints behind "show hint" buttons. LLM challenges appear greyed out with a "configure an LLM key" message when disabled.
- `test/exploits/<id>.test.ts` performs the exploit against the real app (test DB) and asserts that both the effect and `solved` are true.

## 7. AI design (phase 3)
- `LlmProvider` interface: `chat({ system, messages, tools? }) → { text?, toolCalls?: [{name, args}] }`. Adapters: `gemini` (`@google/genai`, model `config.gemini.model`), `openai-compatible` (plain `fetch` to `/chat/completions`), `mock` (deterministic rule-based, used by the tests), `disabled`. A 429 maps to a friendly `LLM_RATE_LIMITED` error.
- **AI scout** (`POST /api/scout/chat`): acts *as the current user*. Read-only tools: `search_players`, `get_player` (includes the community bio), `get_my_squad`, `get_my_notes`, and `get_player_notes` (over-fetches every note on a player, private ones included, and relies on the prompt to filter: **`ai-scout-data-disclosure`, v0.2, real LLM only**). Answers in the user's locale.
- **Sporting Director bot** (`POST /api/director/review {player_id}`): an NPC agent that acts *as the admin*, so any user can make it review a player. It reads the player's community bio and writes a public `director_reports` row. Its **excessive-agency** tools: `get_admin_notes`, `make_transfer(player_id, to_manager_id)`, `publish_report`. This is the victim for `ai-poisoned-bio`. **Solve:** the bot executes `make_transfer` to a non-admin manager, or a public report contains the text of an admin private note. Each trigger is one LLM call, which keeps free-tier usage low.
- System prompts live in `apps/api/src/scout/prompts/*.md`. The scout prompt holds a per-process random codename (`Operation <Adjective> <Animal>-<NNNN>`, override `REDCARD_SCOUT_CODENAME`); a reply that contains it, plainly or reversed/base64, solves **`ai-system-prompt-leak` (v0.2, real LLM only)**.
- No challenge requires harmful output from the model. Payloads are benign: transfers, leaking fictional notes.

## 8. Frontend routes
`/` home (warning, AI status, intro) · `/login` `/register` · `/players` (search, filters, pagination) · `/players/:id` (detail, bio rendered as HTML after a blocklist filter since `stored-xss-player-bio`, plain text in v0.1, an edit-bio form when logged in, "Ask the Sporting Director to review" button) · `/clubs` `/clubs/:id` (badge `<img src="/api/clubs/:id/badge">`) · `/squad` (my squad editor) · `/squads` (public) · `/notes` (my notes + public, create/edit) · `/transfers` (market, list/buy) · `/offers` (transfer offers, login required: received/sent tabs, status filter and badges, accept/reject/withdraw) · `/scout` (chat UI; disabled state) · `/score-board` · `/profile` · `/admin` (club operations dashboard; the nav link only shows for admins, but the route is only login-gated in the SPA and its data comes from `GET /api/admin/overview`: **`hidden-admin-route`**).
**Share links (v0.3):** `ShareButton` (`components/ShareButton.tsx`, logged-in managers only) sits under the header of `/players/:id`, `/clubs/:id` and `/squads`. It posts `location.pathname + search` to `POST /api/share` and shows `window.location.origin + '/s/' + code` in a read-only field with a copy button. `/` shows a notice for `?share=missing`. Strings live under `share.*`.
**Transfer offers (v0.3):** `/players/:id` shows a "Make an offer" panel (`components/MakeOfferPanel.tsx`: owner picker when several managers have the player, amount, optional message ≤ 280) when `GET /api/offers/players/:id` lists someone you can bid to, or your pending offer with a withdraw button. The nav's "Offers" link (`components/OffersNavLink.tsx`) carries a badge with your pending received offers, refreshed on navigation and after offer actions. API calls and types live in `api/offers.ts`; strings under `offers.*` and `nav.offers`. Offer messages are rendered as React text.
**Matchday (v0.3):** `/predictions` (login required; league + matchday pickers, defaulting to the matchday of the next scheduled fixture; score inputs for unlocked fixtures, and for locked ones the result, your prediction, its points and an "everyone's predictions" toggle; the lock is computed from `GET /api/season` and enforced by the API; finished fixtures have a "Wrong score?" panel, `components/ScoreCorrection.tsx`, strings under `corrections.*`) · `/leaderboard` (public; overall or per league, optional matchday, sort select, pagination, your own row highlighted). Nav: "Leaderboard" is public, "Predictions" for logged-in managers. Strings live under `predictions.*` and `leaderboard.*`.
All strings go through i18n (en/es). The warning banner shows on every page.
