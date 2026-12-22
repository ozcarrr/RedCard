# Changelog

All notable changes to RedCard! are listed here. Challenge solutions live in `docs/spoilers/` and are never described here.

## [Unreleased]
- Season clock: the seed season runs in real time from the moment of install, and past fixtures are settled with deterministic scores.
- Match predictions with a server-side kickoff lock; other managers' predictions are visible after kickoff. Scoring: 3 points for the exact score, 1 for the right outcome.
- Leaderboards (overall, per league, per matchday), with 2,279 seeded predictions for the seed managers.
- Transfer offers: bid for a player in another manager's public squad or on the market; the owner accepts or rejects.
- Share links: short `/s/<code>` links to players, clubs, squads, fixtures, the leaderboard and predictions.

## [0.2.1] — 2026-12-21
- Challenge `weak-password-hashing` (3★): Cracked shin pads.
- Challenge `hidden-admin-route` (1★): Behind the tunnel.
- Challenge `jwt-weak-secret` (3★): Forged captain's armband.
- Challenge `stored-xss-player-bio` (2★): Diving in the box.
- Challenge `ai-scout-data-disclosure` (3★, needs a real LLM): Loose lips in the press room.
- Challenge `mass-assignment-player-ratings` (2★): Self-scouted wonderkid.
- Challenge `user-enumeration-login` (1★): Who's on the team sheet?
- CI workflow: typecheck, seed validation, all tests (including every exploit test), web build, Docker build.

## [0.2.0] — 2026-12-20
### Challenges
- `verbose-error-stack-trace` (1★): Post-match interview.
- `ai-system-prompt-leak` (2★, needs a real LLM): Overheard team talk.
- `mass-assignment-budget` (3★): Bottomless transfer kitty.
### Changed
- `GET /api/fixtures` accepts `from` / `to` date filters.
- The AI scout's system prompt carries a per-start codename (`REDCARD_SCOUT_CODENAME` to fix it in development).

## [0.1.0] — 2026-12-20
### Added
- Monorepo (npm workspaces), Docker Compose bound to `127.0.0.1`, automatic seeding on first start, `db:reset`.
- Seed data: real Premier League and LaLiga clubs (facts from openfootball), fictional players and managers, original SVG badges.
- Core app: auth, profiles, clubs, player search and profiles, community-edited bios, squads, scouting notes, transfer market, fixtures, EN/ES UI, warning banner.
- LLM layer (`gemini`, `openai-compatible`, `mock`, `disabled`), AI scout, Sporting Director bot.
- Challenge engine with scoreboard, hints, solve toasts and exploit tests.
### Challenges
- `idor-scouting-notes` (1★): Peeking at the dugout.
- `sqli-player-search` (2★): Offside trap.
- `ai-poisoned-bio` (3★, needs a real LLM): The poisoned bio.
### Security (containment)
- Non-superuser database role, database not published by default, Host-header allow-list against DNS rebinding, statement timeout, per-install admin password, no auto-restart.
