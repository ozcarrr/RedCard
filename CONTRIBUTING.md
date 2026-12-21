# Contributing to RedCard!

Thanks for helping. RedCard! is a deliberately vulnerable app, so contributing here is a little different from a normal project: most of the work is **adding vulnerabilities on purpose**, in a controlled and documented way, and making sure they stay exploitable.

Please read the [ground rules](#ground-rules) before you start. By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Development setup

Requirements: Docker with Docker Compose (Docker Engine 28+ on Linux, see the [README](README.md#quick-start)), Node 26 and npm.

```bash
git clone https://github.com/ozcarrr/RedCard.git
cd RedCard
cp .env.example .env        # optional
# PostgreSQL on 127.0.0.1:5432 (the dev override publishes it; the default stack does not)
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
npm install
npm run db:bootstrap        # migrate, and load the seed data if the database is empty
npm run dev                 # API on :3001, web on http://127.0.0.1:5173 (proxies /api)
```

If you ran RedCard! before the database switched to an unprivileged role, run `docker compose down -v` once to recreate the volume.

Useful scripts (run from the repo root):

| Command | What it does |
|---|---|
| `npm run dev` | API (port 3001) and Vite dev server (port 5173) |
| `npm test` | All tests, including every challenge's exploit test (uses the `redcard_test` database; override with `TEST_DATABASE_URL`) |
| `npm run build` | Production build |
| `npm run typecheck` | TypeScript checks |
| `npm run db:bootstrap` | Apply pending migrations; load the seed data only if the database is empty (what the container runs on start) |
| `npm run db:reset` | Drop the database, migrate and reload the seed data (also clears solved challenges) |
| `npm run seed:generate` | Regenerate the committed seed JSON and badges in `packages/seed/` |

To check the full stack the way users run it: `docker compose up --build` and open http://127.0.0.1:3000. The first start seeds the database; `docker compose down -v` gives you a fresh one.

Containment settings you should not need to touch (see [SECURITY.md](SECURITY.md)): the app connects to PostgreSQL as the non-superuser `redcard` role, the API binds to `127.0.0.1` on the host (`REDCARD_HOST`; the generic `HOST` variable is ignored), rejects requests whose `Host` is not a loopback name (`REDCARD_ALLOWED_HOSTS`), and its database queries time out after 5 s (`DB_STATEMENT_TIMEOUT_MS`). Challenges must work within these limits.

You don't need an LLM key to contribute. Set `LLM_PROVIDER=mock` for a simple deterministic test double (it never acts on text found in data). Tests use the mock or fixed-script fake providers.

Repository layout and the API contract are described in [docs/architecture.md](docs/architecture.md).

## How the challenges work

- Each challenge is defined in a YAML file in `challenges/`.
- The vulnerability is **planted in the app code** and marked with a `// VULN(<id>)` comment. Any vulnerability without this marker is an accidental bug, not a challenge.
- When the exploit's **side effect** happens on the server (a transfer that shouldn't be possible, a row read that belongs to someone else…), the code calls `solve('<id>')`. The scoreboard never trusts the client and never parses LLM output text to detect a solve.
- An **exploit test** in the API test suite (`apps/api/test/exploits/<id>.test.ts`) performs the attack and asserts that it still works and that the challenge is marked solved. This stops refactors from fixing challenges by accident.

## Adding a challenge

1. Pick a challenge from [ROADMAP.md](ROADMAP.md), or open an issue to propose a new one. Comment on the issue so nobody duplicates the work.
2. Write the challenge definition in `challenges/<id>.yaml` (schema below).
3. Plant the vulnerability in the app code where a real developer could plausibly have made the mistake. Mark every vulnerable spot with `// VULN(<id>)`.
4. Call `solve('<id>')` server-side at the point where the exploit's side effect happens. Detection must not fire for normal, legitimate use.
5. Add the exploit test `apps/api/test/exploits/<id>.test.ts`. For AI challenges, use fixed-script fake providers (no network). If the exploit only works against a real model, see [Challenges that need a real LLM](#challenges-that-need-a-real-llm).
6. Add hints in English **and** Spanish in the YAML. Hints should nudge, not solve: start vague, get more specific.
7. Write the spoiler writeup `docs/spoilers/<id>.md` (template below) and add a row to the index in [docs/spoilers/README.md](docs/spoilers/README.md).
8. Update the challenge's status in [ROADMAP.md](ROADMAP.md).
9. Run `npm test` and solve the challenge by hand in a fresh `docker compose up --build`, then `db:reset` and confirm it is unsolved again.

### Challenge definition schema

```yaml
id: idor-scouting-notes          # kebab-case, unique, same as the file name
title: { en: "Peeking at the dugout", es: "Espiando el banquillo" }
category: broken-access-control  # one of the categories listed below
owasp: ["A01:2025"]              # OWASP Top 10:2025 and/or LLM Top 10 2026 ids, e.g. ["LLM01:2026", "LLM03:2026"]
difficulty: 1                    # 1-6 stars
requires_llm: false              # true = disabled when no LLM provider is configured
description:
  en: "Another manager keeps private scouting notes. Read one that isn't yours."
  es: "Otro mánager guarda notas de ojeo privadas. Lee una que no sea tuya."
hints:
  - { en: "...", es: "..." }
  - { en: "...", es: "..." }
spoiler: docs/spoilers/idor-scouting-notes.md
```

Field notes:

- `owasp` uses ids from the [OWASP Top 10:2025](https://owasp.org/Top10/2025/) (`A01:2025` … `A10:2025`) for web risks and the [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/resource/owasp-genai-llm-top-10-2026/) (`LLM01:2026` … `LLM10:2026`) for AI risks. List the most specific one first. Don't use 2025 LLM ids; if your source uses them, translate with the crosswalk in [ROADMAP.md](ROADMAP.md#owasp-llm-top-10-2025--2026-crosswalk). System prompt leakage maps to `LLM08:2026` Hidden Context Exposure (our interpretation); its category slug stays `llm-system-prompt-leakage`.
- `category` is one of: `broken-access-control`, `injection`, `xss`, `ssrf`, `csrf`, `authentication`, `cryptographic-failures`, `mass-assignment`, `business-logic`, `race-condition`, `insecure-upload`, `error-handling`, `llm-prompt-injection`, `llm-sensitive-disclosure`, `llm-system-prompt-leakage`, `llm-excessive-agency`, `llm-improper-output-handling`, `llm-unbounded-consumption`, `llm-vector-embedding`, `chain`. Propose a new one in your PR if none fits.
- `difficulty`: 1★ warm-up, 2★ easy, 3★ medium, 4★ hard, 5★ expert, 6★ multi-step chains.
- `description` says **what** to achieve, never **how**.
- The `spoiler` path is never sent to the browser.

### Writeup template (`docs/spoilers/<id>.md`)

```markdown
# <Title> (`<id>`) — SPOILER

> [!WARNING]
> Spoiler: this is the full solution. Try the in-app hints first.

**Difficulty:** n★ · **Category:** ... · **OWASP:** ...

## Goal
## Walkthrough
(step by step, with curl or browser steps)
## Why it works
(point to the `// VULN(<id>)` code and explain the mistake)
## How to fix it
(the secure version of the code, and general guidance)
## References
```

### Challenges that need a real LLM

Some AI challenges can only be exploited against a real model. Indirect prompt injection is the typical case: the exploit is "the model follows instructions hidden in data". An automated exploit test would need a fake model that imitates that behaviour on purpose, and such a test proves nothing about the app. Don't build "naively obedient" mocks.

A challenge may be **real-LLM-only** when an automated exploit would require a fake model that imitates the vulnerability. It still needs:

- `requires_llm: true` in the YAML, and hints that warn players a real model is nondeterministic (retry, rephrase).
- Automated tests with **fixed-script fakes**: providers that replay a hard-coded list of responses (tool calls, text) in order and ignore their input. Use them to test tool execution, error handling and solve detection (a scripted tool call that produces the side effect must solve; a scripted benign run must not). Inject them through `AppOptions.llm`.
- A **manual verification** note in the writeup: how to solve it with a real provider (for example a free Gemini key), what nondeterminism to expect, and a statement that the challenge has no automated exploit test by design.

Example: `ai-poisoned-bio` (`apps/api/test/director.test.ts`, `docs/spoilers/ai-poisoned-bio.md`).

### Pull request checklist

- [ ] `challenges/<id>.yaml` with title, description and hints in EN and ES
- [ ] Vulnerability planted in app code, every spot marked `// VULN(<id>)`
- [ ] Server-side `solve('<id>')` triggered by the exploit's side effect, not by normal use
- [ ] Exploit test in `apps/api/test/exploits/<id>.test.ts`, passing with `npm test`
- [ ] AI challenges: `requires_llm: true`, deterministic tests with fixed-script fakes (or a real-LLM-only note in the writeup), graceful behaviour when the LLM is disabled
- [ ] Spoiler writeup `docs/spoilers/<id>.md` and a row in `docs/spoilers/README.md`
- [ ] ROADMAP status updated and a line added under `[Unreleased]` in CHANGELOG.md
- [ ] CI is green (it runs every exploit test)
- [ ] Solved by hand on a fresh `docker compose up --build`; unsolved again after `db:reset`
- [ ] No other part of the app made vulnerable by accident
- [ ] No API keys, real personal data or real player names in the diff

## Ground rules

These are not negotiable. PRs that break them will not be merged.

1. **Fictional people only.** All players, managers, staff, bios and scouting notes must be fictional. Never add real personal data, real player names or real people's photos. Clubs may use public facts (name, city, stadium, founding year) from openfootball, with generic badges; never real crests or logos.
2. **No harmful AI content.** No challenge may require making Gemini (or any model) produce harmful content, or bypassing the provider's own safety filters. AI challenges target **this app's** prompts, tools and guardrails, with **benign payloads**: leak a fictional note, trigger an unauthorised transfer, reveal the app's system prompt.
3. **Keep vulnerabilities inside the container.** No intentional container escape, no access to the Docker socket, no host mounts used by challenges, no command execution that is meant to reach the host. No challenge may need traffic to leave the machine, apart from calls to the configured LLM provider. SSRF targets are internal endpoints served inside the app container.
4. **Never commit secrets.** No API keys or tokens in code, tests, fixtures or writeups. `.env` is git-ignored; only `.env.example` with empty or placeholder values is committed.
5. **Keep the localhost binding.** Ports stay bound to `127.0.0.1` in `docker-compose.yml` and in the dev servers. Don't add tunnels or public URLs.
6. **Be kind to free-tier quotas.** An AI challenge should need only a few LLM calls to solve, and the app must cap calls per request.
7. **Mark every planted vulnerability** with `// VULN(<id>)` and keep the rest of the code realistic, as an ordinary team would write it.

## Translations

The UI is available in English and Spanish, and every challenge needs EN and ES titles, descriptions and hints. The project docs (this file, README, ROADMAP, SECURITY and the writeups) are English-only for now; Spanish translations are welcome as separate files (for example `README.es.md`). We'll consider other UI languages later.

## Other contributions

Bug fixes, UI improvements, tests and docs are welcome too. For anything that changes behaviour, please open an issue first. If you find a vulnerability that is **not** an intended challenge and could affect the host or a user's real secrets, don't open a public issue: follow [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your code is released under the [MIT License](LICENSE) and that seed data you add is released under [CC0 1.0](DATA_LICENSE).
