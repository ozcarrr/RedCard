# RedCard! — Stack & Development Proposal

> Status: **APPROVED by owner 2026-12-20**; v0.1 built (see docs/architecture.md for the as-built contract), with the decisions in §0 below.
> Research date: 2026-12-20. Sources verified live by research subagents.

---

## 0. Owner decisions (2026-12-20)
- **Stack approved as proposed**, with one tooling change: **npm workspaces instead of pnpm** (pnpm/corepack aren't installed on the dev machine; npm needs nothing extra). Node **26 LTS**.
- **Seed data: real clubs, fictional players.** Club *facts* (name, city, stadium, founding year) come from openfootball (public domain, credited in DATA_LICENSE/NOTICE). Players, managers (users), scouting notes and bios are fictional. **Badges are original generic SVGs** (colours + initials), never real crests. The README carries a non-affiliation / trademark disclaimer.
- **Languages: EN + ES only** for now.
- **Name:** `RedCard! — Deliberately Vulnerable Football App`.

## 0.1 Shared conventions (all subagents must follow)
| Item | Value |
|---|---|
| Package manager | npm workspaces: `apps/api` (`@redcard/api`), `apps/web` (`@redcard/web`), `packages/seed` (`@redcard/seed`) |
| Node | 26 (Docker image `node:26-alpine`), `engines.node >=24` |
| Ports | Production/compose: one `app` container, Express serves API under `/api` and the built SPA, published **`127.0.0.1:3000:3000`**. `db` (postgres:17-alpine) published **`127.0.0.1:5432:5432`** for local dev only. Dev mode: API on 3001, Vite on 5173 proxying `/api` → 3001 |
| Root scripts | `npm run dev`, `npm run build`, `npm test`, `npm run seed:generate` (regenerates seed JSON), `npm run db:reset` (drop + migrate + load seed) |
| Env vars | `PORT=3000`, `DATABASE_URL`, `JWT_SECRET`, `LLM_PROVIDER` (`auto`\|`gemini`\|`openai-compatible`\|`mock`\|`disabled`; `auto` = gemini if key set else disabled), `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_MODEL`, `OPENAI_COMPAT_API_KEY` |
| Seed output | `packages/seed/data/*.json` + `packages/seed/badges/<club-slug>.svg`, committed |

## 1. Research findings

### 1.1 Football data

| Source | Bundle in public MIT repo? | Why |
|---|---|---|
| **openfootball** (github.com/openfootball) | **Yes** | Public-domain dedication ("use as you please with no restrictions"). Fixtures, clubs, stadiums. No key, no rate limit. Some repos include real squad lists: do not import those. |
| football-data.org | No | Terms §6.1 ban keys in open-source repos, need attribution, and give no sublicensing right. 10 req/min, 12 competitions. |
| TheSportsDB | No (images), unclear (data) | Free key is for "developing and testing". Most logos and photos are third-party or trademarked. |
| API-Football | No | Terms say "We do not provide a 'license' for the use and publication of the data". 100 req/day. |
| StatsBomb / hudl open-data | **Forbidden** | Licence bans distributing or reproducing the data. |
| Wikidata | Facts only | CC0, but player items are personal data and Commons logos are often non-free. |

**Gemini free-tier terms** say "Do not submit sensitive, confidential, or personal information", and human reviewers may read prompts. Real player names, dates of birth and nationalities count as personal data under GDPR.

**Decision proposed:** all players, clubs, managers, badges and kits are **fictional**, produced by a deterministic seeded generator. The output (JSON/SQL plus original SVG badges) is committed to the repo. Only the *competition shape* (round-robin matchdays, league sizes, cup brackets) comes from openfootball (public domain, credited) or a round-robin algorithm. Live football APIs are dropped entirely. If they are ever wanted, they become opt-in with a user-supplied key at runtime. Add `DATA_LICENSE` (seed data under CC0).

With bundled fictional data, "the stack that works best with free football data" stops being a constraint: no data source pushes us toward one framework. The stack below is chosen instead for **how easily realistic vulnerabilities can be planted** and for **contributor familiarity**.

### 1.2 Gemini (Google AI Studio) free tier

| Item | Finding |
|---|---|
| Default model | **`gemini-3.5-flash-lite`**: stable, free tier, function calling + structured output + system instructions, 1M context. Fallback: `gemini-3.1-flash-lite`. Configurable via `GEMINI_MODEL`. |
| Rate limits | Google **no longer publishes** free-tier RPM/RPD. They are shown only per project in the AI Studio dashboard. The app must handle `429 RESOURCE_EXHAUSTED` with backoff and a friendly UI message. |
| SDK | `@google/genai` (Node). The legacy `@google/generative-ai` was deprecated on 2025-11-30. |
| OpenAI-compatible endpoint | `https://generativelanguage.googleapis.com/v1beta/openai/` (beta). Supports tools, so Ollama and LM Studio can share one adapter. |
| Data use | Free-tier prompts are used for training and may be read by humans. EEA/UK/CH users get paid-tier data terms. Users must be 18+. |
| Policy risk | The Prohibited Use Policy bans circumventing *Google's* safety filters. Our challenges target **our app's** system prompt and tools, with benign payloads such as leaking a flag or making an unauthorised transfer. **No challenge may require jailbreaking Gemini into harmful content.** This rule goes in CONTRIBUTING. |

---

## 2. Proposed stack

| Layer | Choice | Why (for a vuln-training app) |
|---|---|---|
| Language | **TypeScript everywhere**, Node 22 LTS | One language for contributors. The same ecosystem as Juice Shop and most bug-bounty SPA targets. |
| Backend | **Express 5** | The most common real-world Node API. Mass assignment (`Object.assign(user, req.body)`), middleware-order auth bugs and JWT mistakes look natural here. |
| Database | **PostgreSQL 17** (Docker) via the `pg` driver | Real concurrency, so **race conditions on bids/budget reproduce honestly** (SQLite serialises writes, and the synchronous better-sqlite3 makes TOCTOU artificial). Real SQLi techniques also work (error-based, UNION, stacked queries, `pg_sleep`). Safe code uses parameterised queries; vulnerable spots use string building, as in real code. No ORM hiding the SQL. |
| Frontend | **React + Vite SPA**, `react-i18next` (EN/ES) | An API-first SPA with a JWT in `localStorage` mirrors modern targets. Stored XSS comes from a "rich bio" rendered with `dangerouslySetInnerHTML`, as real apps do. |
| Auth | Hand-rolled JWT (`jsonwebtoken`) | Room for weak secret / `alg` confusion / missing-verify challenges. |
| LLM layer | `LlmProvider` interface with adapters: **`gemini`** (`@google/genai`, default), **`openai-compatible`** (Ollama/LM Studio/Gemini-compat), **`mock`** (deterministic, for tests/CI), **`disabled`** (no key → AI challenges are greyed out with a clear message) | The app runs without a key, tests don't burn quota, and the provider is swappable. |
| Challenge engine | `challenges/*.yaml` (id, category, OWASP mapping, difficulty 1–6★, hints EN/ES) plus a server-side `solve(id)` event bus called from code paths | The scoreboard detects solves from **side effects** (e.g. a transfer executed against another manager's squad), not by parsing LLM text. That keeps detection reliable even though the LLM is nondeterministic. |
| Writeups | `docs/spoilers/<id>.md`, each opening with a spoiler banner, never linked from the app or README top section | Kept out of the obvious path, as the handoff requires. |
| Tests | Vitest + supertest. **Every challenge ships an exploit test that asserts the vuln still works** (plus the solve fires) | Stops refactors from accidentally "fixing" challenges. |
| Packaging | npm workspaces, `docker compose up` (app + postgres), **ports bound to `127.0.0.1`**, a `reset` command/endpoint that reseeds the database | Self-host only, easy reset after exploitation. |

### Repository layout
```
RedCard/
├─ README.md  ROADMAP.md  LICENSE (MIT)  DATA_LICENSE (CC0)  SECURITY.md  CONTRIBUTING.md
├─ .env.example  .gitignore  docker-compose.yml  Dockerfile
├─ apps/
│  ├─ api/        Express + pg, routes, challenge engine, LLM layer
│  └─ web/        React + Vite, i18n (en, es), warning banner, scoreboard
├─ packages/
│  └─ seed/       deterministic fictional data generator + committed output + SVG badges
├─ challenges/    *.yaml challenge definitions
└─ docs/
   ├─ architecture.md
   └─ spoilers/   solution writeups (spoiler-gated)
```

---

## 3. Development plan — subagent workflow

The orchestrator (main Claude session) writes briefs, sets interface contracts, reviews output and reports to the owner after each phase. Subagents work on **disjoint directories** so they can run in parallel. No subagent runs git write commands; all changes are left uncommitted for `git diff` review.

| Phase | Subagents (parallel within a phase) | Output | Gate |
|---|---|---|---|
| **0. Research** ✅ | Data-sources researcher, Gemini researcher | This proposal | **Owner approves stack** |
| **1. Foundations** | **Scaffolder** (workspace, Docker, `.env.example`, `.gitignore`, LICENSE) · **Docs writer** (README with warning, ROADMAP with challenge levels, SECURITY, CONTRIBUTING, DATA_LICENSE) · **Seed-data generator** (fictional clubs/players/managers/fixtures + SVG badges) | Repo skeleton that `docker compose up` boots | Owner review |
| **2. Core app** | Orchestrator first writes `docs/architecture.md` + the API contract (types/OpenAPI). Then **Backend dev** (auth, managers, squads, players, clubs, challenge engine, scoreboard API, reset) and **Frontend dev** (SPA, EN/ES, warning banner, pages, scoreboard) work in parallel against the contract | Minimal working app | Owner review |
| **3. Starter challenges** | **Challenge author** (classic web challenges + exploit tests + hints + writeups) · **AI engineer** (LLM provider layer, AI scout with tools, no-key fallback, prompt-injection challenge) | 3 challenges solvable end-to-end | Owner review |
| **4. Verification** | **Security reviewer** (no *unintended* harm: container escape, host-reaching RCE, real-secret leaks, non-localhost binding) · **QA runner** (fresh `docker compose up`, run exploit tests, solve each challenge manually via curl) | Review report + fixes | Owner review |
| **5+. Growth** | One **challenge author** subagent per new challenge (or batch), following CONTRIBUTING's checklist | ROADMAP items, one at a time | Per batch |

### Starter challenges (phase 3)
1. **"Peeking at the dugout"** ★: IDOR. Read another manager's private scouting notes via `/api/squads/:id/notes`.
2. **"Offside trap"** ★★: SQL injection in the player search filter, used to dump the `managers` table.
3. **"The poisoned bio"** ★★★ (AI): indirect prompt injection. Edit your player's bio so that when another manager asks the AI scout about that player, the scout calls `transfer_player` or reveals that manager's private notes. Solved by the side effect. Disabled without a key, and `mock` provides a deterministic test.

---

## 4. Open questions for the owner
All resolved, see §0.
