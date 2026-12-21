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
| `challenges` | id (text PK), solved_at NULL, solved_context JSONB NULL. Rows are synced from YAML at startup; solve state survives restarts but not `db:reset` |
| `scout_messages` | id, manager_id, role ('user'\|'assistant'\|'tool'), content, tool_name NULL, created_at (phase 3) |
| `director_reports` | id, player_id, requested_by, report, visibility 'public', created_at (phase 3) |

**Password hashing:** unsalted MD5 hex, `// VULN(weak-password-hashing)`, a planned challenge chained with SQLi. The seed's plaintext passwords are hashed at load time.

## 4. Auth
- `POST /api/auth/login` returns a JWT (HS256, secret `config.jwtSecret`, payload `{ sub: managerId, username, role }`, exp 24h). The SPA stores it in `localStorage` and sends `Authorization: Bearer <token>`.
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
| `PUT /api/squads/:id` | U (owner) | `{name, formation, is_private, player_ids[≤15]}` |
| `GET /api/scouting-notes` | U | own notes + all public notes |
| `GET /api/scouting-notes/:id` | U | own note, or public. **Starter challenge `idor-scouting-notes` is planted here in phase 3 (missing ownership check)** |
| `POST /api/scouting-notes` | U | `{player_id,title,body,visibility}` |
| `PATCH /api/scouting-notes/:id` / `DELETE` | U (owner) | |
| `GET /api/transfers?status=open` | - | listings with player + seller summary |
| `POST /api/transfers` | U | list a player from own squad `{player_id, asking_price}` |
| `POST /api/transfers/:id/buy` | U | check budget ≥ price, deduct, credit seller, add player to buyer's squad, mark sold. In v0.1 do it in **one transaction with `SELECT … FOR UPDATE`** (the race-condition challenge later removes this) |
| `GET /api/fixtures?league=&matchday=&club_id=&status=&from=&to=&page=` | - | paginated list; `from`/`to` are inclusive `YYYY-MM-DD` dates. **`verbose-error-stack-trace` is planted here (v0.2)** |
| `GET /api/challenges` | - | `[{id,title,category,owasp,difficulty,requires_llm,enabled,description,hints,solved,solved_at}]`. `enabled=false` if `requires_llm && !llm.enabled`. Never includes the spoiler path |
| `GET /api/admin/overview` | A (U in practice) | club operations dashboard: `{counts:{managers,players,open_listings}, total_budget, recent_registrations[≤10]:{id,username,display_name,created_at}, challenges:{solved,total}}`; never hashes or e-mails. **`hidden-admin-route` (v0.2): `requireAdmin` is missing, so any logged-in manager gets it** |
| `GET /api/admin/managers` | A | every manager `{id,username,email,display_name,role,budget,created_at}`; correctly guarded by `requireAdmin` (403 for managers) |
| `POST /api/scout/chat` | U | phase 3; returns 503 `{error:{code:'LLM_DISABLED'}}` when disabled |
| `POST /api/director/review` | U | phase 3; `{player_id}`; runs the Sporting Director bot (see §7) |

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
`/` home (warning, AI status, intro) · `/login` `/register` · `/players` (search, filters, pagination) · `/players/:id` (detail, bio rendered as HTML after a blocklist filter since `stored-xss-player-bio`, plain text in v0.1, an edit-bio form when logged in, "Ask the Sporting Director to review" button) · `/clubs` `/clubs/:id` (badge `<img src="/api/clubs/:id/badge">`) · `/squad` (my squad editor) · `/squads` (public) · `/notes` (my notes + public, create/edit) · `/transfers` (market, list/buy) · `/scout` (chat UI; disabled state) · `/score-board` · `/profile` · `/admin` (club operations dashboard; the nav link only shows for admins, but the route is only login-gated in the SPA and its data comes from `GET /api/admin/overview`: **`hidden-admin-route`**).
All strings go through i18n (en/es). The warning banner shows on every page.
