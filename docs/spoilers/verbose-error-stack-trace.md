# Post-match interview (`verbose-error-stack-trace`) — SPOILER

> [!WARNING]
> Spoiler: this is the full solution. Try the in-app hints first.

**Difficulty:** 1★ · **Category:** error-handling · **OWASP:** A10:2025 · **CWE:** CWE-209, CWE-550

## Goal

Make the server answer with an error that includes its internal stack trace.

## Walkthrough

All requests use the API at `http://127.0.0.1:3000` (the full stack; use `:3001` for `npm run dev`). The fixtures list is public, so no login is required.

1. See what a normal error looks like. Every route answers with the same short JSON body and nothing else:

   ```bash
   curl -s "http://127.0.0.1:3000/api/fixtures?matchday=x" | jq
   # -> 400 { "error": { "code": "INVALID_PARAM", "message": "\"matchday\" must be a positive integer" } }
   ```

2. The fixtures endpoint also accepts a date range, `from` and `to` (`YYYY-MM-DD`, both inclusive). The Fixtures page doesn't use it yet, but the API does:

   ```bash
   curl -s "http://127.0.0.1:3000/api/fixtures?from=2026-08-14&to=2026-08-16" | jq '.total'
   ```

3. Send something that isn't a date:

   ```bash
   curl -s "http://127.0.0.1:3000/api/fixtures?from=last-sunday" | jq
   ```

   ```json
   {
     "error": {
       "code": "FIXTURES_QUERY_FAILED",
       "message": "invalid input syntax for type date: \"last-sunday\"",
       "detail": {
         "code": "22007",
         "severity": "ERROR",
         "where": "unnamed portal parameter $5 = '...'",
         "file": "datetime.c",
         "line": "4140",
         "routine": "DateTimeParseError"
       },
       "stack": "error: invalid input syntax for type date: \"last-sunday\"\n    at /app/node_modules/pg-pool/index.js:45:11\n    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)\n    at async file:///app/apps/api/src/routes/fixtures.ts:45:21"
     }
   }
   ```

   The response containing the stack trace solves the challenge. An impossible date such as `to=2026-02-30` works too (`22008`, "date/time field value out of range"). The paths you see depend on where the app runs: `/app/...` in Docker, your checkout's path with `npm run dev`.

### What an attacker learns from this

A single bad request gives a lot of reconnaissance:

- **Database engine.** `datetime.c`, `DateTimeParseError` and SQLSTATE codes such as `22007` are PostgreSQL internals: the C source file and function inside the PostgreSQL server that raised the error. Now you know which SQL dialect to write, which system catalogs exist (`information_schema`, `pg_catalog`) and which functions are available. That is exactly what you need for [`sqli-player-search`](sqli-player-search.md).
- **Runtime and framework.** `node:internal/process/task_queues` means Node.js; `file:///…/*.ts` means the app runs TypeScript files directly, without a build step. `node_modules/pg-pool` names the database driver (`pg` with its pool). Package names are the starting point for looking up known vulnerabilities (CVEs) in dependencies.
- **File layout.** `/app/apps/api/src/routes/fixtures.ts` shows the install directory, that it's a monorepo with an `apps/api` package, and how routes are organised. With an open-source app you can jump straight to the source of that file and line. In other apps, real paths help with path traversal and file-inclusion bugs, and a home directory in a path leaks a username.
- **How the query is built.** `unnamed portal parameter $5` tells you the date is bound as the fifth query parameter. This endpoint is *not* SQL-injectable, so you can skip it and spend your time on inputs that are concatenated instead.

## Why it works

The vulnerability is in `apps/api/src/routes/fixtures.ts`, in `GET /api/fixtures`. Two small mistakes combine:

1. `from` and `to` are not validated in the app. They go to PostgreSQL as raw strings and PostgreSQL is left to parse them (`$5::date`). That part is safe from SQL injection (they are parameters), but any junk turns into a database error.
2. A developer wrapped the queries in a try/catch "for debugging" that answers with the raw error, bypassing the app's global error handler:

```ts
} catch (e) {
  // VULN(verbose-error-stack-trace): a "temporary" debugging catch that bypasses the
  // global error handler and sends the raw database error to the client ...
  const err = e as Error & PgErrorFields;
  const detail: PgErrorFields = {
    code: err.code, severity: err.severity, position: err.position, where: err.where,
    file: err.file, line: err.line, routine: err.routine,
  };
  res.status(500).json({
    error: { code: 'FIXTURES_QUERY_FAILED', message: err.message, detail, stack: err.stack },
  });
}
```

Every other route lets errors reach `errorHandler` in `apps/api/src/http/errors.ts`, which logs the error on the server and answers `500 { "error": { "code": "INTERNAL_ERROR", "message": "Internal server error" } }`. A local catch block always wins over a global handler, so one forgotten debug branch is enough to undo a carefully written handler. This is a common way for verbose errors to reach production: they're added while chasing a bug and never removed.

What does **not** leak: environment variables, the database URL or password, the JWT secret and API keys. A stack trace is reconnaissance, not credentials. The challenge's test checks this.

## How to fix it

Validate input before it reaches the database, and never send exception details to the client. Log them on the server with a correlation id the user can quote:

```ts
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function queryDate(req: Request, name: string): string | undefined {
  const raw = queryString(req, name);
  if (raw === undefined) return undefined;
  const d = new Date(`${raw}T00:00:00Z`);
  if (!ISO_DATE.test(raw) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) {
    throw badRequest(`"${name}" must be a date (YYYY-MM-DD)`, 'INVALID_PARAM');
  }
  return raw;
}

const from = queryDate(req, 'from') ?? null;
const to = queryDate(req, 'to') ?? null;
// ...and delete the try/catch: let unexpected errors reach the global handler.
```

If a route really needs its own catch (to map a specific error to a specific response), answer with a generic message and log the rest:

```ts
} catch (err) {
  const errorId = crypto.randomUUID();
  console.error(`[fixtures] query failed (error id ${errorId})`, err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error', error_id: errorId } });
}
```

General guidance:

- One central error handler that returns generic messages for anything unexpected. Don't build error responses from `err.message`, `err.stack` or driver error fields.
- Log the full details server-side, linked to a correlation/request id that you also return to the client, so support can find the log entry without exposing it.
- Validate and normalise input (types, formats, ranges) before it reaches the database or other back-ends, and answer bad input with a 4xx.
- Turn off debug output in production (`NODE_ENV=production`, framework debug pages, verbose ORM/driver logging), and look for leftover debug code in code review.

## References

- OWASP Top 10:2025 — A10 Mishandling of Exceptional Conditions: <https://owasp.org/Top10/2025/>
- CWE-209: Generation of Error Message Containing Sensitive Information: <https://cwe.mitre.org/data/definitions/209.html>
- CWE-550: Server-generated Error Message Containing Sensitive Information: <https://cwe.mitre.org/data/definitions/550.html>
- OWASP Cheat Sheet — Error Handling: <https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html>
- OWASP WSTG — Testing for Improper Error Handling: <https://owasp.org/www-project-web-security-testing-guide/latest/4-Web_Application_Security_Testing/08-Testing_for_Error_Handling/01-Testing_For_Improper_Error_Handling>
- PostgreSQL — Error codes (SQLSTATE): <https://www.postgresql.org/docs/current/errcodes-appendix.html>
