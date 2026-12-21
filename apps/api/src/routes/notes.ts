// /api/scouting-notes: list, read, create, update, delete.
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { badRequest, forbidden, notFound } from '../http/errors.ts';
import { body, idParam, queryInt, stringField, toPositiveInt } from '../http/params.ts';
import type { Queryable } from '../db/pool.ts';
import { solve } from '../challenges/engine.ts';
import { managerRef } from './shapes.ts';

export const NOTE_TITLE_MAX = 120;
export const NOTE_BODY_MAX = 5000;

interface NoteRow {
  id: number;
  manager_id: number;
  username: string;
  manager_display_name: string;
  player_id: number;
  player_display_name: string;
  title: string;
  body: string;
  visibility: 'private' | 'public';
  created_at: Date;
}

const NOTE_SELECT = `SELECT n.id, n.manager_id, m.username, m.display_name AS manager_display_name,
       n.player_id, p.display_name AS player_display_name,
       n.title, n.body, n.visibility, n.created_at
  FROM scouting_notes n
  JOIN managers m ON m.id = n.manager_id
  JOIN players p ON p.id = n.player_id`;

export function noteJson(row: NoteRow, viewerId: number) {
  return {
    id: row.id,
    manager: managerRef(row.manager_id, row.username, row.manager_display_name),
    player: { id: row.player_id, display_name: row.player_display_name },
    title: row.title,
    body: row.body,
    visibility: row.visibility,
    created_at: row.created_at,
    is_own: row.manager_id === viewerId,
  };
}

export async function findNote(db: Queryable, id: number): Promise<NoteRow | undefined> {
  const { rows } = await db.query<NoteRow>(`${NOTE_SELECT} WHERE n.id = $1`, [id]);
  return rows[0];
}

function parseVisibility(v: unknown): 'private' | 'public' | undefined {
  if (v === undefined) return undefined;
  if (v !== 'private' && v !== 'public') throw badRequest('"visibility" must be "private" or "public"', 'VALIDATION_ERROR');
  return v;
}

export function notesRouter(ctx: AppContext): Router {
  const router = Router();
  router.use(requireAuth);

  // Own notes (any visibility) + everybody's public notes. Optional ?player_id= filter.
  router.get('/', async (req, res) => {
    const user = currentUser(req);
    const playerId = queryInt(req, 'player_id') ?? null;
    const { rows } = await ctx.db.query<NoteRow>(
      `${NOTE_SELECT}
        WHERE (n.manager_id = $1 OR n.visibility = 'public')
          AND ($2::int IS NULL OR n.player_id = $2)
        ORDER BY n.created_at DESC, n.id DESC`,
      [user.id, playerId],
    );
    res.json({ items: rows.map((r) => noteJson(r, user.id)), total: rows.length });
  });

  router.get('/:id', async (req, res) => {
    const user = currentUser(req);
    const note = await findNote(ctx.db, idParam(req));
    if (!note) throw notFound('Scouting note not found');
    // VULN(idor-scouting-notes): missing object-level authorisation (CWE-639 /
    // OWASP A01:2025). Unlike the list endpoint and PATCH/DELETE, this read
    // returns the note by id without checking that the caller owns it or that
    // it is public, so any logged-in manager can read anyone's private note.
    if (note.visibility === 'private' && note.manager_id !== user.id) {
      // Side-effect solve detection: a private note handed to someone who is not
      // its owner is the exact thing the broken check should have prevented.
      await solve('idor-scouting-notes', {
        note_id: note.id,
        owner_id: note.manager_id,
        reader_id: user.id,
      });
    }
    res.json(noteJson(note, user.id));
  });

  router.post('/', async (req, res) => {
    const user = currentUser(req);
    const b = body(req);
    const playerId = toPositiveInt(b.player_id);
    if (playerId === undefined) throw badRequest('"player_id" is required', 'VALIDATION_ERROR');
    const title = stringField(b, 'title', { required: true, max: NOTE_TITLE_MAX })!;
    const text = stringField(b, 'body', { required: true, max: NOTE_BODY_MAX })!;
    const visibility = parseVisibility(b.visibility) ?? 'private';

    const player = await ctx.db.query('SELECT 1 FROM players WHERE id = $1', [playerId]);
    if (!player.rowCount) throw badRequest('Unknown player', 'VALIDATION_ERROR');

    const { rows } = await ctx.db.query<{ id: number }>(
      `INSERT INTO scouting_notes (manager_id, player_id, title, body, visibility)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [user.id, playerId, title, text, visibility],
    );
    res.status(201).json(noteJson((await findNote(ctx.db, rows[0]!.id))!, user.id));
  });

  /** Loads a note the user may modify: 404 if invisible to them, 403 if visible but not theirs. */
  async function ownNote(userId: number, id: number): Promise<NoteRow> {
    const note = await findNote(ctx.db, id);
    if (!note || (note.visibility === 'private' && note.manager_id !== userId)) {
      throw notFound('Scouting note not found');
    }
    if (note.manager_id !== userId) throw forbidden('You can only change your own notes');
    return note;
  }

  router.patch('/:id', async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);
    await ownNote(user.id, id);
    const b = body(req);
    const title = 'title' in b ? stringField(b, 'title', { required: true, max: NOTE_TITLE_MAX }) : undefined;
    const text = 'body' in b ? stringField(b, 'body', { required: true, max: NOTE_BODY_MAX }) : undefined;
    const visibility = parseVisibility(b.visibility);

    await ctx.db.query(
      `UPDATE scouting_notes SET title = COALESCE($1, title), body = COALESCE($2, body),
                                 visibility = COALESCE($3, visibility)
        WHERE id = $4 AND manager_id = $5`,
      [title ?? null, text ?? null, visibility ?? null, id, user.id],
    );
    res.json(noteJson((await findNote(ctx.db, id))!, user.id));
  });

  router.delete('/:id', async (req, res) => {
    const user = currentUser(req);
    const id = idParam(req);
    await ownNote(user.id, id);
    await ctx.db.query('DELETE FROM scouting_notes WHERE id = $1 AND manager_id = $2', [id, user.id]);
    res.status(204).end();
  });

  return router;
}
