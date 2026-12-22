// Share links (v0.3): POST /api/share, GET /api/share/mine, and the GET /s/:code
// redirect (mounted in app.ts, outside /api, before the SPA fallback).
import { randomInt } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { solve } from '../challenges/engine.ts';
import { badRequest, HttpError } from '../http/errors.ts';
import { body, pagination } from '../http/params.ts';
import { normalizeSharePath } from '../lib/share-path.ts';

export const SHARE_CODE_LENGTH = 8;
/** New links per manager per rolling 24 h. Reusing an existing link doesn't count. */
export const SHARE_LINKS_PER_DAY = 50;
const SHARE_CODE_RE = /^[A-Za-z0-9]{8}$/;
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const CODE_ATTEMPTS = 5;
/** Namespace for the per-manager advisory lock (`pg_advisory_xact_lock(ns, manager_id)`). */
const SHARE_LOCK_NS = 727006;

/** Where an unknown, malformed or no-longer-valid code lands. */
export const SHARE_MISSING_PATH = '/?share=missing';

export function generateShareCode(): string {
  let code = '';
  for (let i = 0; i < SHARE_CODE_LENGTH; i += 1) code += BASE62[randomInt(BASE62.length)];
  return code;
}

interface ShareRow {
  code: string;
  target_path: string;
  hits: number;
  created_at: Date;
}

function shareJson(row: ShareRow) {
  return { code: row.code, path: row.target_path, hits: row.hits, created_at: row.created_at };
}

export function shareRouter(ctx: AppContext): Router {
  const router = Router();
  router.use(requireAuth);

  router.post('/', async (req, res) => {
    const user = currentUser(req);
    const path = normalizeSharePath(body(req).path);
    if (path === null) {
      throw badRequest('"path" must be the path of a page in this app', 'INVALID_SHARE_PATH');
    }

    const client = await ctx.db.connect();
    try {
      await client.query('BEGIN');
      // One creator at a time, so the reuse check and the daily quota hold under concurrency.
      await client.query('SELECT pg_advisory_xact_lock($1, $2)', [SHARE_LOCK_NS, user.id]);

      const existing = await client.query<ShareRow>(
        'SELECT code, target_path, hits, created_at FROM share_links WHERE created_by = $1 AND target_path = $2',
        [user.id, path],
      );
      if (existing.rows[0]) {
        await client.query('COMMIT');
        res.json({ ...shareJson(existing.rows[0]), reused: true });
        return;
      }

      const { rows: countRows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM share_links
          WHERE created_by = $1 AND created_at > now() - interval '1 day'`,
        [user.id],
      );
      if ((countRows[0]?.n ?? 0) >= SHARE_LINKS_PER_DAY) {
        throw new HttpError(
          429,
          'SHARE_RATE_LIMITED',
          `You can create at most ${SHARE_LINKS_PER_DAY} share links a day`,
        );
      }

      let created: ShareRow | undefined;
      for (let attempt = 0; attempt < CODE_ATTEMPTS && !created; attempt += 1) {
        const { rows } = await client.query<ShareRow>(
          `INSERT INTO share_links (code, target_path, created_by) VALUES ($1, $2, $3)
           ON CONFLICT (code) DO NOTHING
           RETURNING code, target_path, hits, created_at`,
          [generateShareCode(), path, user.id],
        );
        created = rows[0];
      }
      if (!created) throw new Error('could not allocate a unique share code');
      await client.query('COMMIT');
      res.status(201).json({ ...shareJson(created), reused: false });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  });

  router.get('/mine', async (req, res) => {
    const user = currentUser(req);
    const { page, pageSize, offset } = pagination(req);
    const { rows } = await ctx.db.query<ShareRow & { total: number }>(
      `SELECT code, target_path, hits, created_at, count(*) OVER ()::int AS total
         FROM share_links WHERE created_by = $1
        ORDER BY created_at DESC, code
        LIMIT $2 OFFSET $3`,
      [user.id, pageSize, offset],
    );
    let total = rows[0]?.total;
    if (total === undefined) {
      const c = await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM share_links WHERE created_by = $1', [
        user.id,
      ]);
      total = c.rows[0]?.n ?? 0;
    }
    res.json({ items: rows.map(shareJson), total, page, page_size: pageSize });
  });

  return router;
}

/**
 * Detection for `open-redirect-share-link`: resolves the redirect target the way
 * a browser does and marks the challenge solved when it lands on another origin.
 * Never throws: scoreboard bookkeeping must not break the redirect.
 */
async function detectOffSiteRedirect(ctx: AppContext, req: Request, code: string, target: string): Promise<void> {
  try {
    const here = new URL(`${req.protocol}://${req.get('host')}${req.originalUrl}`);
    if (!URL.canParse(target, here)) return; // the browser can't follow it either
    const destination = new URL(target, here);
    if (destination.origin === here.origin) return;
    await solve('open-redirect-share-link', { code, target, destination: destination.href }, ctx.db);
  } catch (err) {
    console.error('[share] could not record open-redirect-share-link solve:', (err as Error).message);
  }
}

/**
 * GET /s/:code. A 302 to the stored target if normalizeSharePath still accepts
 * it, to `/?share=missing` otherwise.
 */
export function shareRedirect(ctx: AppContext): RequestHandler {
  return async (req, res) => {
    res.set('Referrer-Policy', 'no-referrer');
    res.set('Cache-Control', 'no-store');

    const code = typeof req.params.code === 'string' ? req.params.code : '';
    let target: string | null = null;
    if (SHARE_CODE_RE.test(code)) {
      const { rows } = await ctx.db.query<{ target_path: string }>(
        'SELECT target_path FROM share_links WHERE code = $1',
        [code],
      );
      // Re-check the stored path, in case the row was changed behind our back.
      // VULN(open-redirect-share-link): same incomplete check as on create, so `/\host` is followed off-site.
      target = rows[0] ? normalizeSharePath(rows[0].target_path) : null;
      if (target !== null && req.method === 'GET') {
        await ctx.db.query('UPDATE share_links SET hits = hits + 1 WHERE code = $1', [code]);
        await detectOffSiteRedirect(ctx, req, code, target);
      }
    }
    res.redirect(302, target ?? SHARE_MISSING_PATH);
  };
}
