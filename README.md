# RedCard! — Deliberately Vulnerable Football App

> [!CAUTION]
> **This application is intentionally vulnerable.** It is full of security holes on purpose.
>
> - **Run it only on your own machine.** It binds to `127.0.0.1` by default. Keep it that way.
> - **Never deploy it on a public server**, a shared network, or a cloud VM with open ports.
> - **Never put real data in it**: no real names, emails, passwords or personal information.
> - Solving a challenge can mean reading environment variables or calling the LLM with your key. If you enable the AI features, **use only a free-tier Gemini API key from a throwaway Google project with no billing attached.**

RedCard! is a football (soccer) fantasy-manager web app with a scout chatbot, built **insecure on purpose** so you can practise finding and exploiting real-world bugs, in the spirit of [OWASP Juice Shop](https://owasp.org/www-project-juice-shop/). Clone it, run it locally with one command, and work through challenges that cover classic web vulnerabilities (IDOR, SQL injection, XSS, SSRF, JWT mistakes, race conditions…) and AI/LLM vulnerabilities (prompt injection, excessive agency, system prompt leakage…). A built-in scoreboard detects when you have solved each one. New challenges are added over time; see the [roadmap](ROADMAP.md).

## Features

- **Fantasy squads**: build and manage your squad within a transfer budget.
- **Transfer market**: list players and buy them from other managers, or make offers for players in their squads.
- **Match predictions and leaderboards**: predict scores before kickoff, earn points at full time (3 for the exact score, 1 for the right result) and climb the overall or per-league leaderboard. A season clock replays the 2026/27 season from the day you install, so there are always upcoming matches.
- **Player and club profiles**: real clubs, fictional players, community-edited player bios and private or public scouting notes.
- **AI scout**: an LLM chatbot that answers questions about players and clubs by reading bios and scouting notes, plus a "Sporting Director" bot that reviews players.
- **English and Spanish UI**.
- **Scoreboard**: lists every challenge with its difficulty, category and OWASP mapping, gives hints, and detects solves automatically from what your exploit actually did on the server.

## Quick start

**Requirements:** [Docker](https://docs.docker.com/get-docker/) with Docker Compose. On Linux, use **Docker Engine 28 or newer**: older versions let other machines on your LAN reach ports published on `127.0.0.1` by routing straight to the container. For local development without the app container: Node 26 and npm.

```bash
git clone https://github.com/ozcarrr/RedCard.git
cd RedCard
cp .env.example .env        # optional: only needed to change settings or add an LLM key
docker compose up --build
```

Open **http://127.0.0.1:3000**.

The first start creates the schema and loads the seed data automatically. Later starts keep your data (nothing is reloaded or duplicated). The app is published on `127.0.0.1:3000` only; the database is not published at all. Do not change the binding to `0.0.0.0`. Nothing restarts on its own: after a reboot, run `docker compose up` again.

> [!IMPORTANT]
> **Upgrading an existing install?** The database now uses an unprivileged `redcard` role, which is created only when the data volume is first initialised. Run `docker compose down -v` once (this wipes the old database), then `docker compose up --build`.

**Admin account.** The `admin` password is not in the repo: a random one is generated when the seed is loaded, and it is not printed. Getting admin access is part of the game. To choose it yourself (for example while developing), set `REDCARD_ADMIN_PASSWORD` in `.env` before the first start or before `db:reset`.

**Logins survive restarts.** The server signs logins with `JWT_SECRET`, or a fixed built-in default if you leave it unset, so your session keeps working after a restart. Set a long random `JWT_SECRET` for anything beyond a throwaway local instance — the built-in default is weak on purpose.

### Resetting

Exploits change data. To restore the seed data and clear solved challenges:

```bash
docker compose run --rm app npm run db:reset
```

To start completely from scratch: `docker compose down -v && docker compose up --build`.

### Local development

```bash
# PostgreSQL only, published on 127.0.0.1:5432 by the dev override file
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
npm install
npm run db:bootstrap        # migrate and load the seed data if the database is empty
npm run dev                 # API on :3001, web on http://127.0.0.1:5173
```

Vite serves the web app on http://127.0.0.1:5173 and proxies `/api` to the API on port 3001. Use `npm run db:reset` to drop everything and reload the seed. Run the test suite, including the exploit tests, with `npm test`. See [CONTRIBUTING.md](CONTRIBUTING.md) for more.

The API only answers requests addressed to `127.0.0.1`, `localhost` or `[::1]` (other `Host` headers get `421`, which blocks DNS-rebinding attacks from web pages you visit). If you really need another name, set `REDCARD_ALLOWED_HOSTS` in `.env`, but every name you add weakens that protection. Never add a public domain.

## AI features (optional)

The AI challenges use an LLM. **They are optional**: without a key the app runs normally and AI challenges are shown as disabled on the scoreboard.

To enable them with Google Gemini (free tier):

1. Create a **new, throwaway Google Cloud project** with **no billing account attached**.
2. Create an API key for it in [Google AI Studio](https://aistudio.google.com/).
3. Put it in `.env`:

   ```dotenv
   GEMINI_API_KEY=your-key-here
   # GEMINI_MODEL=gemini-3.5-flash-lite   # default; change if you want another model
   ```

4. Restart: `docker compose up --build`.

Things to know about the Gemini free tier (see the [Gemini API Additional Terms](https://aistudio.google.com/docs/terms) and [rate limits](https://aistudio.google.com/docs/rate-limits)):

- **Rate limits are per project**, not per key, and Google shows them only in your [AI Studio dashboard](https://aistudio.google.com/). When you hit a limit, the app shows a friendly "try again later" message.
- **Prompts on the free tier may be used to improve Google products and may be read by human reviewers.** That is one reason all players, managers and notes in RedCard! are fictional. Do not type real personal data into the scout. (Users in the EEA, Switzerland and the UK get the paid-tier data-use terms even on free quota.)
- You must be **18 or older** to use the Gemini API.

**Other providers.** Set `LLM_PROVIDER` in `.env`:

| `LLM_PROVIDER` | What it does |
|---|---|
| `auto` (default) | Gemini if `GEMINI_API_KEY` is set, otherwise disabled |
| `gemini` | Google Gemini via `@google/genai` |
| `openai-compatible` | Any OpenAI-compatible endpoint, such as a local [Ollama](https://ollama.com/) or LM Studio. Set `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_MODEL` and, if needed, `OPENAI_COMPAT_API_KEY` |
| `mock` | Deterministic fake responses, no network (used by tests) |
| `disabled` | AI features off |

Example for [Ollama](https://ollama.com/) running on your host:

```dotenv
LLM_PROVIDER=openai-compatible
# With `npm run dev` (the API runs on your host):
OPENAI_COMPAT_BASE_URL=http://127.0.0.1:11434/v1
# With `docker compose up` (the API runs in a container):
# OPENAI_COMPAT_BASE_URL=http://host.docker.internal:11434/v1
OPENAI_COMPAT_MODEL=llama3.1   # any model you have pulled that supports tool calling
```

The simplest setup for Ollama is local development mode, because the API then reaches Ollama on `127.0.0.1` directly. From the container, `host.docker.internal` works out of the box on Docker Desktop (macOS, Windows); on Linux it also needs `extra_hosts: ["host.docker.internal:host-gateway"]` on the `app` service and Ollama listening on an address the container can reach. **Do not make Ollama listen on `0.0.0.0` on a network you don't control.** Small local models are less reliable at tool calling, so some AI challenges may be harder or flakier with them.

The AI challenges never require making the model produce harmful content. They target **this app's** prompts and tools, with harmless goals such as leaking a fictional note or triggering an unauthorised transfer.

## Challenges and scoreboard

Open the **Score Board** in the app to see all challenges. Each challenge has:

- a **difficulty** from 1★ (warm-up) to 6★ (expert chains),
- a **category** and an **OWASP mapping** ([OWASP Top 10:2025](https://owasp.org/Top10/2025/) for web bugs, [OWASP Top 10 for LLM Applications 2026](https://genai.owasp.org/resource/owasp-genai-llm-top-10-2026/) for AI bugs),
- one or more **hints**, revealed on demand in the app, in English and Spanish.

Solves are detected on the server from the **side effect** of your exploit (for example, a transfer that should never have happened), so you never have to submit a flag. Progress is stored in the database; `db:reset` clears it.

v0.1 ships three starter challenges (1★ IDOR, 2★ SQL injection, 3★ AI indirect prompt injection). The full planned catalogue is in [ROADMAP.md](ROADMAP.md).

Full solutions exist but are deliberately kept out of the way; see [Spoilers](#spoilers) at the very bottom of this page.

## Data and trademarks

- **Clubs are real; players are not.** Club names, cities, stadiums and founding years are public facts taken from [openfootball](https://github.com/openfootball), which is dedicated to the public domain.
- **Badges are original, generic artwork** (colours and initials) generated for this project. They are not official club crests.
- **All players, managers, bios and scouting notes are fictional.** Any resemblance to real people, living or dead, is coincidental.
- RedCard! is **not affiliated with, endorsed by or sponsored by** any club, league or federation. All trademarks belong to their respective owners.

See [DATA_LICENSE](DATA_LICENSE) and [NOTICE](NOTICE) for details.

## Contributing

New challenges, fixes and translations are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, the challenge format and the ground rules.

## Security

The vulnerabilities in this app are **intentional**. Please do not report them as security issues. Some problems are still worth reporting, such as a bug that escapes the container or breaks the localhost binding: see [SECURITY.md](SECURITY.md).

## License

- **Code:** [MIT](LICENSE).
- **Seed data** (fictional players, managers, bios, notes, generated badges): CC0 1.0. See [DATA_LICENSE](DATA_LICENSE).

---

## Spoilers

> [!WARNING]
> Solution writeups give away the answers. Try the challenges first and use the in-app hints.

Writeups live in [`docs/spoilers/`](docs/spoilers/README.md).
