# Security Policy

## RedCard! is vulnerable on purpose

RedCard! is a security-training app. It contains **intentional vulnerabilities**, and those are features, not bugs. Every intended vulnerability is part of a challenge, listed on the in-app scoreboard or in [ROADMAP.md](ROADMAP.md), and marked in the code with a `// VULN(<challenge-id>)` comment.

**Please do not report intended vulnerabilities.** If you found SQL injection in the player search, well done: check the scoreboard.

## Run it safely

- Run RedCard! **only on your own machine**. It binds to `127.0.0.1` by default; never change that, never expose it to a network, and **never deploy it on a public host**.
- Never put real data in it.
- If you enable the AI features, use a **free-tier Gemini key from a throwaway Google project with no billing attached**. Solved exploits may read environment variables or call the LLM with your key.

## Containment

The challenges are meant to stay inside the app. Several defences exist for that reason only. They are **not** challenges, and breaking them is in scope (see below):

- **Localhost only.** Docker publishes the app on `127.0.0.1:3000` only, and the database is not published at all (it sits on an internal Docker network with no internet access). Run on the host, the API binds to `127.0.0.1` (`REDCARD_HOST` overrides it; the generic `HOST` variable is ignored). On Linux, use Docker Engine 28 or newer, because older versions let LAN hosts route to `127.0.0.1`-published container ports.
- **Host header check.** The API answers only requests addressed to `127.0.0.1`, `localhost` or `[::1]` and returns `421` otherwise, so a malicious web page can't use DNS rebinding to drive the app from your browser.
- **Unprivileged database role.** The app connects as `redcard`, which is not a PostgreSQL superuser. SQL injection reaches the app's own tables, not `COPY … TO PROGRAM`, server files or new roles. Queries time out after 5 seconds.
- **Hardened containers.** The app runs as the unprivileged `node` user with all capabilities dropped and `no-new-privileges`, with no Docker socket and no host mounts. No container restarts on its own.
- **Set a strong JWT secret for real use.** Tokens are signed with `JWT_SECRET`; left empty or `change-me`, the server falls back to a fixed, guessable built-in secret (fine for a throwaway local instance, but it is a deliberate weakness — the `jwt-weak-secret` challenge). Set a long random `JWT_SECRET` to turn it off.

## What to report

Please report problems where the app is dangerous in ways it is **not** meant to be:

- A vulnerability that **escapes the app container** or otherwise affects the host machine (for example host file access, host command execution, access to the Docker socket).
- A way to **leak a user's real API key or other secrets** beyond what a documented challenge is designed to expose.
- Anything that **breaks the localhost binding** or makes the app reachable from other machines by default.
- A way around the **containment defences** listed above: for example, running commands or reading files in the database container through the app's database role, getting past the `Host` check, or reaching the database from outside the Docker network with the default `docker-compose.yml`.
- **Vulnerable dependencies** in code that is not part of a challenge, where the vulnerability is not intended.
- A vulnerability without a `// VULN(...)` marker that is **not part of any challenge**.
- A challenge that is **unsolvable**, or that can be solved in a much easier, unintended way (for example, the scoreboard marks it solved without the exploit). For these, a normal GitHub issue is fine unless the shortcut also falls into one of the categories above.

## How to report

For anything in the list above except broken challenges, please report it **privately** using GitHub's private vulnerability reporting on this repository: go to the **Security** tab and choose **Report a vulnerability** ([GitHub docs](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately)). Do not open a public issue.

Include:

- what you found and why it is outside the intended challenges,
- steps to reproduce on a fresh `docker compose up --build`,
- the impact (host, secrets, network exposure…),
- the RedCard! version or commit you tested.

This is a volunteer project, so there is no bounty and no guaranteed response time, but we will acknowledge valid reports and credit you in the fix unless you prefer to stay anonymous.

## Supported versions

Only the latest release and the `main` branch receive fixes.
