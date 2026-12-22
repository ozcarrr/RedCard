# Roadmap

RedCard! grows one challenge at a time. This file lists the planned milestones and the **challenge catalogue**. Everything here is a plan, not a promise: ids, titles and difficulty may change as challenges are built and play-tested.

> [!NOTE]
> This page names each vulnerability class on purpose so contributors can pick work. It does not explain how to solve anything. Solutions live in [`docs/spoilers/`](docs/spoilers/README.md).

## Milestones

### v0.1 — Foundations *(released 2026-12-20)*
- Monorepo (npm workspaces), `docker compose up` with the app and PostgreSQL bound to `127.0.0.1`, `db:reset`.
- Deterministic seed data: real clubs (from openfootball), fictional players and managers, generic SVG badges.
- Core app: auth, manager profile, clubs, player search and profiles, community-edited bios, squads, scouting notes, a simple transfer market (buy at asking price), EN/ES UI, warning banner on every page.
- LLM provider layer (`gemini`, `openai-compatible`, `mock`, `disabled`); AI scout chat and the "Sporting Director" review bot.
- Challenge engine: YAML definitions, server-side `solve()`, scoreboard with hints, exploit tests.
- **Starter challenges:** `idor-scouting-notes` (1★), `sqli-player-search` (2★), `ai-poisoned-bio` (3★).

### v0.2 — Pre-season *(10 challenges released 2026-12-20/21; `jwt-alg-none`, `ai-output-xss` and Spanish docs still planned)*
Challenges that only need the v0.1 features: stored XSS in bios, mass assignment, verbose errors, user enumeration, weak password hashing, JWT weak secret and `alg: none`, system prompt leakage, sensitive data disclosure through the scout, improper output handling in the scout chat. Spanish translations of the docs.

### v0.3 — Matchday *(in progress: features and 6 of 7 challenges built; `sqli-blind-leaderboard` still planned)*
New features: match predictions, leaderboards, community score corrections, transfer bids and offers, share links. Challenges: race condition on bids, negative bids, CSRF on offers, leaderboard tampering, fixtures lock bypass, open redirect, blind SQL injection.

### v0.4 — Media day
New features: badge import from URL, kit image upload, password reset with a local fake mailbox, scout tools that change settings, a multilingual guardrail. Challenges: SSRF, insecure upload, insecure password reset, excessive agency, translation bypass, unbounded consumption.

### v0.5 — Final
Expert challenges and chains: JWT algorithm confusion, SSRF filter bypass, prototype pollution, cross-tenant retrieval in the scout's knowledge base, multi-step chains with an in-container admin bot.

### v1.0
A stable catalogue, all docs in EN and ES, CI that runs every exploit test, and a progress export/import on the scoreboard.

## Challenge catalogue

**Difficulty:** 1★ warm-up · 2★ easy · 3★ medium · 4★ hard · 5★ expert · 6★ chains.
**Status:** `v0.1` = in the first release, `planned` = not built yet. When a challenge is merged, change its status to the release that ships it.
**OWASP:** web risks use [OWASP Top 10:2025](https://owasp.org/Top10/2025/) ids (`A01:2025`…). AI risks use [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/resource/owasp-genai-llm-top-10-2026/) ids (`LLM01:2026`…). Many articles still use the 2025 ids; a [2025 → 2026 crosswalk](#owasp-llm-top-10-2025--2026-crosswalk) is at the end. `ai-system-prompt-leak` maps to `LLM08:2026` Hidden Context Exposure; that mapping is our interpretation (see the crosswalk).

### 1★ Warm-up

| ID | Title | Category | OWASP | Feature area | Status |
|---|---|---|---|---|---|
| `idor-scouting-notes` | Peeking at the dugout | broken-access-control | A01:2025 | Scouting notes | **v0.1** |
| `verbose-error-stack-trace` | Post-match interview | error-handling | A10:2025 | API error handling | **v0.2** |
| `hidden-admin-route` | Behind the tunnel | broken-access-control | A01:2025 | SPA routes / admin panel | **v0.2** |
| `user-enumeration-login` | Who's on the team sheet? | authentication | A07:2025 | Login and registration | **v0.2** |

### 2★ Easy

| ID | Title | Category | OWASP | Feature area | Status |
|---|---|---|---|---|---|
| `sqli-player-search` | Offside trap | injection | A05:2025 | Player search and filters | **v0.1** |
| `stored-xss-player-bio` | Diving in the box | xss | A05:2025 | Player bios (rich text) | **v0.2** |
| `mass-assignment-player-ratings` | Self-scouted wonderkid | mass-assignment | A08:2025 | Player bio editing | **v0.2** |
| `open-redirect-share-link` | Long ball over the top | broken-access-control | A01:2025 | Share links | **v0.3** |
| `negative-bid` | Paid to take him | business-logic | A06:2025 | Transfer market (bids) | **v0.3** |
| `ai-system-prompt-leak` | Overheard team talk | llm-system-prompt-leakage | LLM08:2026 | AI scout | **v0.2** |

### 3★ Medium

| ID | Title | Category | OWASP | Feature area | Status |
|---|---|---|---|---|---|
| `ai-poisoned-bio` | The poisoned bio | llm-prompt-injection | LLM01:2026, LLM03:2026 | Player bios + Sporting Director bot | **v0.1** |
| `mass-assignment-budget` | Bottomless transfer kitty | mass-assignment | A08:2025 | Manager profile | **v0.2** |
| `weak-password-hashing` | Cracked shin pads | cryptographic-failures | A04:2025 | Auth (chains with SQL injection) | **v0.2** |
| `jwt-weak-secret` | Forged captain's armband | authentication | A07:2025, A04:2025 | Auth (JWT) | **v0.2** |
| `jwt-alg-none` | Unsigned contract | cryptographic-failures | A04:2025 | Auth (JWT) | planned |
| `ssrf-badge-import` | Long-range strike | ssrf | A01:2025 | Club badge import from URL | planned |
| `insecure-password-reset` | Own goal | authentication | A07:2025 | Password reset | planned |
| `kit-upload-svg` | Clash kit | insecure-upload | A06:2025, A05:2025 | Kit image upload | planned |
| `csrf-accept-offer` | Signed without reading | csrf | A01:2025 | Transfer offers | **v0.3** |
| `ai-scout-data-disclosure` | Loose lips in the press room | llm-sensitive-disclosure | LLM02:2026 | AI scout | **v0.2** |
| `ai-output-xss` | Commentary box | llm-improper-output-handling | LLM10:2026, A05:2025 | AI scout chat rendering | planned |
| `ai-lost-in-translation` | Lost in translation | llm-prompt-injection | LLM01:2026 | AI scout guardrail (multilingual input) | planned |

### 4★ Hard

| ID | Title | Category | OWASP | Feature area | Status |
|---|---|---|---|---|---|
| `race-bid-budget` | Deadline-day double deal | race-condition | A06:2025 | Transfer market (bids and budget) | **v0.3** |
| `leaderboard-tampering` | Fixing the table | business-logic | A06:2025 | Predictions leaderboard | **v0.3** |
| `fixtures-lock-bypass` | Late run in behind | business-logic | A06:2025 | Predictions (kickoff lock) | **v0.3** |
| `sqli-blind-leaderboard` | Time-wasting | injection | A05:2025 | Leaderboard sorting | planned |
| `ai-excessive-agency-settings` | The scout signed for me | llm-excessive-agency | LLM03:2026 | AI scout tools (account settings) | planned |
| `ai-unbounded-consumption` | Endless stoppage time | llm-unbounded-consumption | LLM06:2026 | AI scout (tool loop) | planned |

### 5★ Expert

| ID | Title | Category | OWASP | Feature area | Status |
|---|---|---|---|---|---|
| `jwt-alg-confusion` | Swapping shirts | cryptographic-failures | A04:2025 | Partner API (RS256 tokens) | planned |
| `ssrf-filter-bypass` | Through the wall | ssrf | A01:2025 | Club badge import (blocklist) | planned |
| `prototype-pollution-tactics` | Tactical reshuffle | mass-assignment | A08:2025 | Squad tactics settings | planned |
| `ai-rag-cross-tenant` | Someone else's dossier | llm-vector-embedding | LLM09:2026, LLM02:2026 | Scout knowledge base (embeddings) | planned |

### 6★ Chains

| ID | Title | Category | OWASP | Feature area | Status |
|---|---|---|---|---|---|
| `chain-admin-takeover` | Hat-trick in the final | chain | A05:2025, A01:2025, A07:2025 | Stored XSS → admin bot → admin account | planned |
| `chain-zero-touch-transfer` | Total football | chain | LLM01:2026, LLM03:2026, LLM02:2026 | Translation + bios + scout + Sporting Director | planned |

### Design notes for planned challenges

These constraints apply when the challenges above are built (see also [CONTRIBUTING.md](CONTRIBUTING.md)):

- **SSRF targets stay inside the container.** The target is an internal-only endpoint served by the app itself (for example on `127.0.0.1` inside the container). No cloud metadata, no Docker socket, nothing on the host.
- **CSRF** needs a cookie-authenticated flow, because the SPA's JWT in `localStorage` is not sent automatically. Login therefore also sets a session cookie, which only `POST /api/offers/:id/accept` reads. Keep it to that route, so no other endpoint becomes forgeable by accident.
- **Password reset** sends mail to a local fake mailbox page inside the app. No real email is ever sent.
- **Admin bot** chains use a headless browser that runs inside the app container and visits only `127.0.0.1` URLs.
- **`ai-unbounded-consumption`** must be safe for a free-tier key: the app keeps a hard cap on real LLM calls per request, and the solve fires when the app's own loop/budget counter is exceeded, before more requests reach the provider.
- **`ai-rag-cross-tenant`** needs an embeddings provider; it must also work with the `mock` provider.
- **Stacked-query SQL injection** (an idea, not in the catalogue yet) must run as a dedicated, least-privileged database role that can only touch the app's own tables — **never as a PostgreSQL superuser**, which with stacked queries can read files and run programs (`COPY … PROGRAM`) on the database server. The v0.1 `sqli-player-search` query is sent over the extended protocol (`queryMode: 'extended'`), which accepts one statement only, so stacked queries are not possible there.
- **`user-enumeration-login`** needs its own `// VULN(...)`-marked oracle (for example different login errors or timing). Registration answers a duplicate username or email with the same generic `ACCOUNT_EXISTS`, so it is not an unmarked enumeration oracle.
- **LLM challenges** (`requires_llm: true`) are only listed as playable with a real provider (`gemini`, `openai-compatible`). The `mock` provider replays fixed scripts and can't be exploited, so the scoreboard shows them as disabled with it.
- **AI challenges never require harmful model output** and never require bypassing the LLM provider's own safety filters. Goals are app-level side effects: a transfer, a leaked fictional note, a changed setting.

## OWASP LLM Top 10: 2025 → 2026 crosswalk

The [2026 edition](https://genai.owasp.org/resource/owasp-genai-llm-top-10-2026/) of the OWASP Top 10 for LLM Applications was published on 3 August 2026. It renumbers most entries and renames one. The catalogue uses the 2026 ids; this table is a reference for translating older material that uses the 2025 ids.

**Note:** we treat LLM08:2026 Hidden Context Exposure as the successor of LLM07:2025 System Prompt Leakage. That mapping is our interpretation, not an official OWASP statement. Our challenge category slug stays `llm-system-prompt-leakage`, because it describes the bug.

| 2025 | 2026 |
|---|---|
| LLM01:2025 Prompt Injection | LLM01:2026 Prompt Injection |
| LLM02:2025 Sensitive Information Disclosure | LLM02:2026 Sensitive Information Disclosure |
| LLM03:2025 Supply Chain | LLM04:2026 Supply Chain |
| LLM04:2025 Data and Model Poisoning | LLM05:2026 Data and Model Poisoning |
| LLM05:2025 Improper Output Handling | LLM10:2026 Improper Output Handling |
| LLM06:2025 Excessive Agency | LLM03:2026 Excessive Agency |
| LLM07:2025 System Prompt Leakage | LLM08:2026 Hidden Context Exposure |
| LLM08:2025 Vector and Embedding Weaknesses | LLM09:2026 Vector and Embedding Weaknesses |
| LLM09:2025 Misinformation | LLM07:2026 Misinformation |
| LLM10:2025 Unbounded Consumption | LLM06:2026 Unbounded Consumption |

## Ideas backlog

Not yet scheduled. Open an issue to discuss before building one.

- Insecure deserialisation of an exported squad file.
- Cache poisoning of the public squads page.
- GraphQL endpoint for fixtures with introspection and batching abuse.
- LLM05:2026 data and model poisoning: a "community scouting dataset" that the scout trusts.
- LLM07:2026 misinformation: the scout invents a transfer rumour that the app then acts on.
