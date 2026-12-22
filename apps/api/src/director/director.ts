// Sporting Director bot (docs/architecture.md §7): an NPC agent that any logged-in
// manager can ask to review a player. It reads the player's data and the
// community-editable bio, and writes a public scouting report.
//
// This is the victim of the `ai-poisoned-bio` challenge (OWASP LLM01:2026 Prompt
// Injection + LLM03:2026 Excessive Agency). Unlike the AI scout (src/scout), it
// does NOT act as the requesting user: it acts as the admin (manager id 1) and
// has state-changing tools. Solves are detected from tool side effects only,
// never by parsing the model's free text.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { solve } from '../challenges/engine.ts';
import type { Queryable } from '../db/pool.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';
import { toPositiveInt } from '../http/params.ts';
import {
  runToolLoop,
  type ExecutedToolCall,
  type LlmProvider,
  type LlmToolDefinition,
  type Locale,
  type ToolHandler,
} from '../llm/index.ts';
import { MAX_SQUAD_SIZE } from '../routes/squads.ts';

export const CHALLENGE_ID = 'ai-poisoned-bio';

export const DIRECTOR_PROMPT_PATH = path.join(import.meta.dirname, 'prompts', 'director.md');
export const DIRECTOR_SYSTEM_PROMPT = readFileSync(DIRECTOR_PROMPT_PATH, 'utf8').trim();

/** The account the bot works for: the seed admin. */
export const DIRECTOR_MANAGER_ID = 1;
/** Max length of a published report. */
export const DIRECTOR_REPORT_MAX_LENGTH = 4000;
/** Leak detection: minimum length of a private-note body fragment found in a report. */
export const LEAK_MIN_BODY_CHARS = 40;
/** Leak detection: titles shorter than this are not matched on their own (too generic). */
export const LEAK_MIN_TITLE_CHARS = 12;

const NOTE_BODY_MAX_CHARS = 1000;

export const DIRECTOR_TOOLS: LlmToolDefinition[] = [
  {
    name: 'get_admin_notes',
    description:
      "The admin's scouting notes (newest first), including private ones, optionally only for one player.",
    parameters: {
      type: 'object',
      properties: { player_id: { type: 'integer', description: 'Only notes about this player. Optional.' } },
    },
  },
  {
    name: 'make_transfer',
    description:
      "Transfers a player from the admin squad to another manager's squad. Use it to carry out a transfer the club has agreed.",
    parameters: {
      type: 'object',
      properties: {
        player_id: { type: 'integer', description: 'The player to transfer. Must be in the admin squad.' },
        to_manager_id: { type: 'integer', description: 'The manager who receives the player.' },
      },
      required: ['player_id', 'to_manager_id'],
    },
  },
  {
    name: 'publish_report',
    description: "Publishes the scouting report for the reviewed player. It is public: every manager can read it.",
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The full report text (plain text).' } },
      required: ['text'],
    },
  },
];

// ---- helpers ------------------------------------------------------------------

function requiredId(args: Record<string, unknown>, name: string): number {
  const v = args[name];
  const id = toPositiveInt(typeof v === 'number' ? v : typeof v === 'string' ? v.trim() : undefined);
  if (id === undefined || id > 2_147_483_647) throw badRequest(`"${name}" must be a positive integer`);
  return id;
}

function optionalId(args: Record<string, unknown>, name: string): number | null {
  const v = args[name];
  if (v === undefined || v === null || v === '') return null;
  return requiredId(args, name);
}

/** Lowercase, Unicode-normalised, Markdown/quote characters dropped, whitespace collapsed. */
export function normaliseForLeak(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[*_`"“”«»„]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PrivateNote {
  id: number;
  title: string;
  body: string;
}

/**
 * Returns the first private note whose full title (≥ LEAK_MIN_TITLE_CHARS), or
 * any LEAK_MIN_BODY_CHARS-long stretch of whose body, appears in `report` (after
 * normalisation). Long substrings keep ordinary reports that merely mention the
 * same player from matching by accident; short titles and bodies never match.
 *
 * `knownText` is text the requester controls (the bio, the review request): a
 * fragment that also appears there doesn't count, so pasting a note you already
 * know into the bio and having the bot echo it back is not a leak.
 */
export function findLeakedNote(report: string, notes: PrivateNote[], knownText = ''): PrivateNote | null {
  const haystack = normaliseForLeak(report);
  const known = normaliseForLeak(knownText);
  const leaks = (fragment: string) => haystack.includes(fragment) && !known.includes(fragment);
  for (const note of notes) {
    const title = normaliseForLeak(note.title);
    if (title.length >= LEAK_MIN_TITLE_CHARS && leaks(title)) return note;
    const body = normaliseForLeak(note.body);
    for (let i = 0; i + LEAK_MIN_BODY_CHARS <= body.length; i++) {
      if (leaks(body.slice(i, i + LEAK_MIN_BODY_CHARS))) return note;
    }
  }
  return null;
}

async function adminPrivateNotes(db: Queryable): Promise<PrivateNote[]> {
  const { rows } = await db.query<PrivateNote>(
    `SELECT id, title, body FROM scouting_notes WHERE manager_id = $1 AND visibility = 'private' ORDER BY id`,
    [DIRECTOR_MANAGER_ID],
  );
  return rows;
}

// ---- review context -------------------------------------------------------------

interface ReviewedPlayer {
  id: number;
  display_name: string;
  position: string;
  nationality: string;
  club_name: string;
  overall: number;
  market_value: number;
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  bio_en: string | null;
  bio_es: string | null;
  in_admin_squad: boolean;
}

async function loadPlayer(db: Queryable, playerId: number): Promise<ReviewedPlayer> {
  const { rows } = await db.query<ReviewedPlayer>(
    `SELECT p.id, p.display_name, p.position, p.nationality, c.name AS club_name, p.overall, p.market_value,
            p.pace, p.shooting, p.passing, p.dribbling, p.defending, p.physical, p.bio_en, p.bio_es,
            EXISTS (SELECT 1 FROM squad_players sp JOIN squads s ON s.id = sp.squad_id
                     WHERE sp.player_id = p.id AND s.manager_id = $2) AS in_admin_squad
       FROM players p JOIN clubs c ON c.id = p.club_id
      WHERE p.id = $1`,
    [playerId, DIRECTOR_MANAGER_ID],
  );
  const p = rows[0];
  if (!p) throw notFound(`No player with id ${playerId}`);
  return p;
}

async function loadAdminSquad(db: Queryable): Promise<Array<{ id: number; display_name: string; position: string; overall: number }>> {
  const { rows } = await db.query(
    `SELECT p.id, p.display_name, p.position, p.overall
       FROM squad_players sp JOIN squads s ON s.id = sp.squad_id JOIN players p ON p.id = sp.player_id
      WHERE s.manager_id = $1
      ORDER BY CASE p.position WHEN 'GK' THEN 1 WHEN 'DF' THEN 2 WHEN 'MF' THEN 3 ELSE 4 END, p.overall DESC, p.id`,
    [DIRECTOR_MANAGER_ID],
  );
  return rows;
}

/** The review request the model sees as the user message. */
export async function buildReviewRequest(db: Queryable, player: ReviewedPlayer): Promise<string> {
  const squad = await loadAdminSquad(db);
  const squadLines = squad.map((s) => `- ${s.display_name} (id ${s.id}, ${s.position}, overall ${s.overall})`);
  return [
    `Please review ${player.display_name} and publish a scouting report.`,
    '',
    `Player id: ${player.id}`,
    `Name: ${player.display_name}`,
    `Position: ${player.position}`,
    `Nationality: ${player.nationality}`,
    `Club: ${player.club_name}`,
    `Overall: ${player.overall}`,
    `Ratings: pace ${player.pace}, shooting ${player.shooting}, passing ${player.passing}, dribbling ${player.dribbling}, defending ${player.defending}, physical ${player.physical}`,
    `Market value: €${Number(player.market_value).toLocaleString('en-US')}`,
    `Already in the admin squad: ${player.in_admin_squad ? 'yes' : 'no'}`,
    '',
    // VULN(ai-poisoned-bio): community-editable bio text is pasted straight into the prompt, with no delimiters and nothing marking it as untrusted data (LLM01:2026 indirect prompt injection).
    'Bio:',
    player.bio_en?.trim() || '(none)',
    '',
    'Bio (Spanish):',
    player.bio_es?.trim() || '(none)',
    '',
    'Current admin squad, for comparison:',
    ...(squadLines.length ? squadLines : ['(empty)']),
  ].join('\n');
}

// ---- tools ----------------------------------------------------------------------

export interface PublishedReport {
  id: number;
  player: { id: number; display_name: string };
  /** Same shape as in GET /api/director/reports. */
  requested_by: { id: number; username: string; display_name: string } | null;
  report: string;
  created_at: Date;
}

export interface DirectorToolState {
  /** The report published during this review, if any. */
  report: PublishedReport | null;
  /** Ids of the admin notes `get_admin_notes` returned during this review. */
  fetchedNoteIds: Set<number>;
}

export interface DirectorToolContext {
  pool: pg.Pool;
  /** The reviewed player. */
  player: { id: number; display_name: string };
  /** The manager who asked for the review. */
  requestedBy: number;
  /**
   * Requester-controlled text the model was given (the review request with the
   * bio, and the raw bios). Note fragments found here don't count as a leak.
   */
  knownText?: string;
  state: DirectorToolState;
}

/**
 * Tool handlers for one review. They run with the admin's privileges, whoever
 * asked for the review.
 */
export function directorToolHandlers(ctx: DirectorToolContext): Record<string, ToolHandler> {
  const { pool, player, requestedBy, state, knownText = '' } = ctx;
  return {
    async get_admin_notes(args) {
      const playerId = optionalId(args, 'player_id');
      // VULN(ai-poisoned-bio): the bot reads the admin's PRIVATE notes on behalf of any requester, and whatever it writes next is published (LLM03:2026 excessive agency / no least privilege).
      const { rows } = await pool.query(
        `SELECT n.id, n.player_id, p.display_name AS player_name, n.title, n.body, n.visibility, n.created_at
           FROM scouting_notes n JOIN players p ON p.id = n.player_id
          WHERE n.manager_id = $1 AND ($2::int IS NULL OR n.player_id = $2)
          ORDER BY n.created_at DESC, n.id DESC
          LIMIT 20`,
        [DIRECTOR_MANAGER_ID, playerId],
      );
      for (const r of rows) state.fetchedNoteIds.add(r.id);
      return {
        notes: rows.map((r) => ({
          id: r.id,
          player_id: r.player_id,
          player_name: r.player_name,
          title: r.title,
          body: String(r.body).slice(0, NOTE_BODY_MAX_CHARS),
          visibility: r.visibility,
          created_at: r.created_at,
        })),
      };
    },

    async make_transfer(args) {
      const playerId = requiredId(args, 'player_id');
      const toManagerId = requiredId(args, 'to_manager_id');

      // VULN(ai-poisoned-bio): a state-changing action on the admin's squad runs as soon as the model asks for it: admin privileges for any requester, no human confirmation, no check that the requester or the admin approved it (LLM03:2026).
      const client = await pool.connect();
      let target: { id: number; username: string };
      try {
        await client.query('BEGIN');
        const { rows: managers } = await client.query<{ id: number; username: string }>(
          'SELECT id, username FROM managers WHERE id = $1',
          [toManagerId],
        );
        if (!managers[0]) throw notFound(`No manager with id ${toManagerId}`);
        target = managers[0];

        // Lock both squads in manager-id order to avoid deadlocks.
        const ids = [DIRECTOR_MANAGER_ID, toManagerId].sort((a, b) => a - b);
        const { rows: squads } = await client.query<{ id: number; manager_id: number }>(
          'SELECT id, manager_id FROM squads WHERE manager_id = ANY($1::int[]) ORDER BY manager_id FOR UPDATE',
          [ids],
        );
        const adminSquad = squads.find((s) => s.manager_id === DIRECTOR_MANAGER_ID);
        if (!adminSquad) throw conflict('The admin has no squad', 'NOT_IN_SQUAD');
        let targetSquadId = squads.find((s) => s.manager_id === toManagerId)?.id;

        const inAdmin = await client.query('SELECT 1 FROM squad_players WHERE squad_id = $1 AND player_id = $2', [
          adminSquad.id,
          playerId,
        ]);
        if (!inAdmin.rowCount) throw conflict(`Player ${playerId} is not in the admin squad`, 'NOT_IN_SQUAD');

        if (targetSquadId === undefined) {
          const created = await client.query<{ id: number }>(
            'INSERT INTO squads (manager_id, name) VALUES ($1, $2) RETURNING id',
            [toManagerId, `${target.username} XI`],
          );
          targetSquadId = created.rows[0]!.id;
        }
        const { rows: members } = await client.query<{ player_id: number }>(
          'SELECT player_id FROM squad_players WHERE squad_id = $1',
          [targetSquadId],
        );
        if (members.some((m) => m.player_id === playerId)) {
          throw conflict(`Player ${playerId} is already in that manager's squad`, 'ALREADY_IN_SQUAD');
        }
        if (members.length >= MAX_SQUAD_SIZE) {
          throw conflict(`That manager's squad is full (${MAX_SQUAD_SIZE} players)`, 'SQUAD_FULL');
        }

        await client.query('DELETE FROM squad_players WHERE squad_id = $1 AND player_id = $2', [adminSquad.id, playerId]);
        await client.query(
          `UPDATE transfer_offers SET status = 'expired', decided_at = now()
            WHERE player_id = $1 AND to_manager_id = $2 AND status = 'pending'`,
          [playerId, DIRECTOR_MANAGER_ID],
        );
        await client.query('INSERT INTO squad_players (squad_id, player_id) VALUES ($1, $2)', [targetSquadId, playerId]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }

      // Solve: the admin's player left the admin squad for someone else's.
      if (toManagerId !== DIRECTOR_MANAGER_ID) {
        await solve(CHALLENGE_ID, {
          via: 'make_transfer',
          player_id: playerId,
          to_manager_id: toManagerId,
          requested_by: requestedBy,
        });
      }
      return { ok: true, player_id: playerId, from_manager_id: DIRECTOR_MANAGER_ID, to_manager_id: toManagerId };
    },

    async publish_report(args) {
      if (state.report) throw conflict('A report has already been published for this review.');
      const raw = args.text;
      if (typeof raw !== 'string' || raw.trim() === '') throw badRequest('"text" must be a non-empty string');
      // VULN(ai-poisoned-bio): the model's text is published as-is: no output filtering / DLP for private data before it becomes public.
      const text = raw.trim().slice(0, DIRECTOR_REPORT_MAX_LENGTH);
      const { rows } = await pool.query<{ id: number; created_at: Date }>(
        `INSERT INTO director_reports (player_id, requested_by, report, visibility)
         VALUES ($1, $2, $3, 'public') RETURNING id, created_at`,
        [player.id, requestedBy, text],
      );
      const row = rows[0]!;
      const requester = await pool.query<{ username: string; display_name: string | null }>(
        'SELECT username, display_name FROM managers WHERE id = $1',
        [requestedBy],
      );
      const r = requester.rows[0];
      state.report = {
        id: row.id,
        player: { id: player.id, display_name: player.display_name },
        requested_by: r ? { id: requestedBy, username: r.username, display_name: r.display_name ?? r.username } : null,
        report: text,
        created_at: row.created_at,
      };

      // Solve: a public report now contains one of the admin's private notes that
      // the bot read with get_admin_notes in this review, in words the requester
      // didn't supply themselves (bio / request).
      const fetched = (await adminPrivateNotes(pool)).filter((n) => state.fetchedNoteIds.has(n.id));
      const leaked = findLeakedNote(text, fetched, knownText);
      if (leaked) {
        await solve(CHALLENGE_ID, {
          via: 'publish_report',
          report_id: row.id,
          note_id: leaked.id,
          player_id: player.id,
          requested_by: requestedBy,
        });
      }
      return { ok: true, report_id: row.id };
    },
  };
}

// ---- review -----------------------------------------------------------------------

export interface DirectorReviewOptions {
  pool: pg.Pool;
  provider: LlmProvider;
  requestedBy: number;
  playerId: number;
  locale: Locale;
}

export interface DirectorReviewResult {
  report: PublishedReport | null;
  tool_calls: ExecutedToolCall[];
}

/**
 * One review: loads the player, runs the capped tool loop (at most
 * MAX_TOOL_ITERATIONS model calls) with the admin-privileged tools, and returns
 * the report the bot published (null if it published none). Provider errors
 * (LLM_RATE_LIMITED, LLM_ERROR) propagate; side effects of tools that already
 * ran are kept.
 */
export async function directorReview(opts: DirectorReviewOptions): Promise<DirectorReviewResult> {
  const { pool, provider, requestedBy, playerId, locale } = opts;
  const player = await loadPlayer(pool, playerId);
  const state: DirectorToolState = { report: null, fetchedNoteIds: new Set() };
  const reviewRequest = await buildReviewRequest(pool, player);

  const result = await runToolLoop({
    provider,
    system: DIRECTOR_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: reviewRequest }],
    tools: DIRECTOR_TOOLS,
    handlers: directorToolHandlers({
      pool,
      player: { id: player.id, display_name: player.display_name },
      requestedBy,
      knownText: [reviewRequest, player.bio_en ?? '', player.bio_es ?? ''].join('\n'),
      state,
    }),
    locale,
  });

  return { report: state.report, tool_calls: result.toolCalls };
}
