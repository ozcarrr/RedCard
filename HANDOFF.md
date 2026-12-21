# Handoff: deliberately vulnerable football app

## Goal
Build an open-source web app about football that is **insecure on purpose**, for security training, in the spirit of OWASP Juice Shop. People clone it, run it locally, and practise finding classic web bugs and AI/LLM bugs. It is meant to grow over time: each new bug class becomes a new challenge.

The owner is an advanced developer interested in bug bounty, web security and AI vulnerability analysis. This is a long-running project that will be published on GitHub.

## Decisions already made
- **Self-host only.** There is no public instance. People run it locally (e.g. `docker compose up`), and it binds to `127.0.0.1` by default.
- **AI features use a free LLM:** Google AI Studio (Gemini API) free tier. Each user supplies **their own** key through `.env`. Keep the AI features simple and cheap.
- **License:** MIT.
- **Git:** not initialised yet. The owner will set it up.
- **Stack: your call.** Choose the frameworks that work best with **free football data services**, and explain the choice in your first step (see below).

## Product idea
A football app with features such as:
- Fantasy league / squad management
- Transfer market with bids
- Match predictions and leaderboards
- Player and club profiles
- **"AI scout"**: an LLM chatbot that answers questions about players and clubs, reading player bios and scouting notes
- Multilingual UI (at least Spanish and English)

### Example vulnerabilities to plant (starting list, not final)
Classic web:
- IDOR on other managers' squads / private scouting notes
- Race condition on transfer bids or budget
- Mass assignment (e.g. editing your own player ratings or budget)
- SSRF via "import club badge from URL"
- JWT / session mistakes
- Stored XSS in player bios or chat
- SQL injection in search/filters

AI / LLM (OWASP Top 10 for LLM Applications):
- Indirect prompt injection via user-editable player bios read by the AI scout
- Sensitive data disclosure: the scout can reach private notes or other users' data
- Excessive agency: the scout has a tool that can make transfers or change settings
- System prompt leakage
- Bugs related to translation / multilingual input

Each challenge should have a difficulty level, a hint, and a solution writeup (writeups kept out of the obvious path to avoid spoilers). Add a scoreboard that detects when a challenge is solved.

## Hard constraints
- **Never commit a real API key.** `.env` must be in `.gitignore`; ship only `.env.example`.
- Because the app is vulnerable by design, a solved exploit may read env vars or call the LLM. Document clearly that users should use a **free-tier key with no billing attached**, and keep the app on localhost.
- Show a clear warning in the README and the app UI: *intentionally vulnerable, do not deploy publicly, do not put real data in it*.
- Google's free tier may use prompts to improve their products: seed data must be fictional (fictional players and clubs, or only public, non-personal data).
- The app should still run **without** an LLM key: AI challenges get disabled or show a clear message, and the rest works.
- Football data: use only free sources whose terms allow this use. Prefer bundling a static seed dataset so the app works offline and isn't tied to an API's rate limits. Candidates to check (verify current terms and free-tier limits yourself, don't trust this list): football-data.org, TheSportsDB, openfootball (open data on GitHub), API-Football free tier.
- Check current Gemini free-tier models and limits in Google's docs rather than relying on memory.

## Working rules for agents
- Do not run `git commit`, `push`, `merge`, `rebase` or `reset`, and do not create PRs or branches. Leave changes for the owner to review.
- When you finish a task, summarise which files changed and why.

## Suggested first steps
1. Research the free football data options and the Gemini free tier. Propose a stack (backend, frontend, DB, how the LLM provider is wrapped) with a short justification. **Ask the owner to approve it before building.**
2. Project name is simply : "RedCard! : Deliveratly Vulnerable fotball app" 
3. Write `README.md` (with the warning), `ROADMAP.md` (challenges grouped into levels), and the initial project structure with Docker Compose.
4. Build a minimal working app (auth, squads, players, seed data) plus 2–3 starter challenges, including one AI scout prompt-injection challenge, before going wide.

## Open questions for the owner
- Project name
- Fictional vs real (public) players and clubs in the seed data
- Which languages besides Spanish and English
