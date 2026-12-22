import { existsSync } from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import type pg from 'pg';
import { config as defaultConfig, type Config } from './config.ts';
import type { AppContext } from './context.ts';
import { getPool, isDbUp } from './db/pool.ts';
import { apiNotFound, errorHandler } from './http/errors.ts';
import { authRouter } from './routes/auth.ts';
import { meRouter } from './routes/me.ts';
import { leaguesRouter } from './routes/leagues.ts';
import { clubsRouter } from './routes/clubs.ts';
import { playersRouter } from './routes/players.ts';
import { squadsRouter } from './routes/squads.ts';
import { notesRouter } from './routes/notes.ts';
import { transfersRouter } from './routes/transfers.ts';
import { offersRouter } from './routes/offers.ts';
import { fixturesRouter } from './routes/fixtures.ts';
import { fixturePredictionsRouter, predictionsRouter, seasonRouter } from './routes/predictions.ts';
import { correctionsRouter } from './routes/corrections.ts';
import { leaderboardRouter } from './routes/leaderboard.ts';
import type { Clock } from './lib/season-clock.ts';
import { directorRouter, scoutRouter } from './routes/scout.ts';
import { adminRouter } from './routes/admin.ts';
import { shareRedirect, shareRouter } from './routes/share.ts';
import { challengesRouter } from './challenges/routes.ts';
import { createProvider, type LlmProvider } from './llm/index.ts';

export const WEB_DIST_DIR = path.resolve(import.meta.dirname, '../../web/dist');

export interface AppOptions {
  config?: Config;
  /** Health probe for the database; injectable for tests. */
  checkDb?: () => Promise<boolean>;
  /** Serve the built SPA from apps/web/dist. Defaults to `config.isProduction`. */
  serveWeb?: boolean;
  webDistDir?: string;
  /** Database pool used by the routes. Defaults to the shared pool (DATABASE_URL). */
  pool?: pg.Pool;
  /** LLM provider for the AI features. Defaults to the one selected by `config.llm`; tests inject fakes. */
  llm?: LlmProvider;
  /** Real-time source for the season clock (lib/season-clock.ts). Defaults to the system clock; tests move it. */
  now?: Clock;
}

export function createApp(options: AppOptions = {}): Express {
  const cfg = options.config ?? defaultConfig;
  const checkDb = options.checkDb ?? isDbUp;
  const serveWeb = options.serveWeb ?? cfg.isProduction;
  const webDistDir = options.webDistDir ?? WEB_DIST_DIR;

  const ctx: AppContext = { config: cfg, db: options.pool ?? getPool(), now: options.now };

  const app = express();
  // Read by the auth middleware (JWT secret, token registry), so tests can inject
  // their own config and the middleware uses the same pool as the routes.
  app.locals.config = cfg;
  app.locals.db = ctx.db;

  // Containment (not a challenge): DNS-rebinding guard. A malicious web page can
  // point its own domain at 127.0.0.1 and then talk to this app from the
  // victim's browser; such requests carry the attacker's domain in the Host
  // header. Only loopback names are accepted (REDCARD_ALLOWED_HOSTS overrides).
  const allowedHosts = new Set(cfg.allowedHosts);
  app.use((req, res, next) => {
    // req.hostname: Host header without the port ("[::1]" keeps its brackets).
    const hostname = (req.hostname ?? '').toLowerCase();
    if (allowedHosts.has(hostname)) {
      next();
      return;
    }
    res.status(421).json({
      error: {
        code: 'MISDIRECTED_REQUEST',
        message: 'Host not allowed. RedCard! only answers on 127.0.0.1 / localhost.',
      },
    });
  });

  app.use(express.json({ limit: '1mb' }));

  // ---- API ---------------------------------------------------------------
  const api = express.Router();

  api.get('/health', async (_req, res) => {
    const dbUp = await checkDb();
    res.json({
      status: 'ok',
      name: 'RedCard!',
      llm: { provider: cfg.llm.provider, enabled: cfg.llm.enabled },
      db: dbUp ? 'up' : 'down',
    });
  });

  api.use('/auth', authRouter(ctx));
  api.use('/me', meRouter(ctx));
  api.use('/leagues', leaguesRouter(ctx));
  api.use('/clubs', clubsRouter(ctx));
  api.use('/players', playersRouter(ctx));
  api.use('/squads', squadsRouter(ctx));
  api.use('/scouting-notes', notesRouter(ctx));
  api.use('/transfers', transfersRouter(ctx));
  api.use('/offers', offersRouter(ctx));
  api.use('/fixtures', fixturesRouter(ctx));
  api.use('/fixtures', fixturePredictionsRouter(ctx));
  api.use('/predictions', predictionsRouter(ctx));
  api.use('/corrections', correctionsRouter(ctx));
  api.use('/leaderboard', leaderboardRouter(ctx));
  api.use('/season', seasonRouter(ctx));
  api.use('/admin', adminRouter(ctx));
  api.use('/share', shareRouter(ctx));
  api.use('/challenges', challengesRouter(ctx));
  const llm = options.llm ?? createProvider(cfg.llm);
  api.use('/scout', scoutRouter(ctx, llm));
  api.use('/director', directorRouter(ctx, llm));

  app.use('/api', api);
  app.use('/api', apiNotFound);

  // ---- Share links (v0.3): /s/:code → 302 to an allow-listed in-app path -----
  app.get('/s/:code', shareRedirect(ctx));

  // ---- SPA (production) --------------------------------------------------
  if (serveWeb) {
    const indexHtml = path.join(webDistDir, 'index.html');
    if (existsSync(indexHtml)) {
      app.use(express.static(webDistDir, { index: false }));
      // SPA fallback: any non-API GET returns index.html (client-side routing).
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(indexHtml);
      });
    } else {
      console.warn(`[app] serveWeb is on but ${indexHtml} is missing; run "npm run build" first.`);
    }
  }

  app.use(errorHandler);

  return app;
}
