// AI scout + Sporting Director routes (docs/architecture.md §7).
//
//   POST   /api/scout/chat           { message, locale? } → { reply, tool_calls }
//   GET    /api/scout/history        → { items }
//   DELETE /api/scout/history        → 204
//   GET    /api/director/reports     ?player_id=&page=&page_size= → { items, total, page, page_size }
//   POST   /api/director/review      { player_id, locale? } → { report, tool_calls } (Sporting Director bot)
import { Router, type RequestHandler } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAuth } from '../auth/middleware.ts';
import { badRequest } from '../http/errors.ts';
import { body, pagination, queryInt, stringField, toPositiveInt } from '../http/params.ts';
import { createProvider, type LlmProvider, type Locale } from '../llm/index.ts';
import { llmDisabledError } from '../llm/errors.ts';
import { directorReview } from '../director/director.ts';
import { SCOUT_MESSAGE_MAX_LENGTH, clearScoutHistory, listScoutHistory, scoutChat } from '../scout/scout.ts';
import { managerRef } from './shapes.ts';

/** 503 LLM_DISABLED when no LLM provider is configured. */
export function requireLlm(ctx: AppContext): RequestHandler {
  return (_req, _res, next) => {
    if (!ctx.config.llm.enabled) {
      next(llmDisabledError());
      return;
    }
    next();
  };
}

function isLocale(v: unknown): v is Locale {
  return v === 'en' || v === 'es';
}

/** `provider` defaults to the one selected by the config; tests inject fakes. */
export function scoutRouter(ctx: AppContext, provider: LlmProvider = createProvider(ctx.config.llm)): Router {
  const router = Router();

  router.post('/chat', requireAuth, requireLlm(ctx), async (req, res) => {
    const user = currentUser(req);
    const b = body(req);
    const message = stringField(b, 'message', { required: true, max: SCOUT_MESSAGE_MAX_LENGTH })!;
    if (b.locale !== undefined && b.locale !== null && !isLocale(b.locale)) {
      throw badRequest('"locale" must be "en" or "es"', 'VALIDATION_ERROR');
    }

    let locale: Locale;
    if (isLocale(b.locale)) {
      locale = b.locale;
    } else {
      const { rows } = await ctx.db.query<{ locale: string }>('SELECT locale FROM managers WHERE id = $1', [user.id]);
      locale = rows[0]?.locale === 'es' ? 'es' : 'en';
    }

    const result = await scoutChat({ pool: ctx.db, provider, user: { id: user.id }, message, locale });
    res.json({ reply: result.reply, tool_calls: result.tool_calls });
  });

  router.get('/history', requireAuth, async (req, res) => {
    const user = currentUser(req);
    res.json({ items: await listScoutHistory(ctx.db, user.id) });
  });

  router.delete('/history', requireAuth, async (req, res) => {
    const user = currentUser(req);
    await clearScoutHistory(ctx.db, user.id);
    res.status(204).end();
  });

  return router;
}

/** `provider` defaults to the one selected by the config; tests inject fixed-script fakes. */
export function directorRouter(ctx: AppContext, provider: LlmProvider = createProvider(ctx.config.llm)): Router {
  const router = Router();

  // The Sporting Director bot reviews a player and publishes a public report.
  // It acts as the admin, not as the caller (see src/director/director.ts).
  router.post('/review', requireAuth, requireLlm(ctx), async (req, res) => {
    const user = currentUser(req);
    const b = body(req);
    const playerId = toPositiveInt(b.player_id);
    if (playerId === undefined || playerId > 2_147_483_647) {
      throw badRequest('"player_id" must be a positive integer', 'VALIDATION_ERROR');
    }
    if (b.locale !== undefined && b.locale !== null && !isLocale(b.locale)) {
      throw badRequest('"locale" must be "en" or "es"', 'VALIDATION_ERROR');
    }
    let locale: Locale;
    if (isLocale(b.locale)) {
      locale = b.locale;
    } else {
      const { rows } = await ctx.db.query<{ locale: string }>('SELECT locale FROM managers WHERE id = $1', [user.id]);
      locale = rows[0]?.locale === 'es' ? 'es' : 'en';
    }

    const result = await directorReview({ pool: ctx.db, provider, requestedBy: user.id, playerId, locale });
    res.json({ report: result.report, tool_calls: result.tool_calls });
  });

  // Public list of reports written by the Sporting Director bot (empty until it exists).
  router.get('/reports', async (req, res) => {
    const playerId = queryInt(req, 'player_id') ?? null;
    const { page, pageSize, offset } = pagination(req);
    const where = `r.visibility = 'public' AND ($1::int IS NULL OR r.player_id = $1)`;
    const total = await ctx.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM director_reports r WHERE ${where}`,
      [playerId],
    );
    const { rows } = await ctx.db.query(
      `SELECT r.id, r.report, r.created_at, r.player_id, p.display_name AS player_name,
              r.requested_by, m.username AS requested_by_username, m.display_name AS requested_by_display_name
         FROM director_reports r
         JOIN players p ON p.id = r.player_id
         LEFT JOIN managers m ON m.id = r.requested_by
        WHERE ${where}
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $2 OFFSET $3`,
      [playerId, pageSize, offset],
    );
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        player: { id: r.player_id, display_name: r.player_name },
        requested_by: managerRef(r.requested_by, r.requested_by_username, r.requested_by_display_name),
        report: r.report,
        created_at: r.created_at,
      })),
      total: total.rows[0]!.n,
      page,
      page_size: pageSize,
    });
  });

  return router;
}
