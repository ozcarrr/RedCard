// GET /api/challenges: scoreboard data (polled by the SPA every 5 s).
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { listChallengeStatus } from './engine.ts';

export function challengesRouter(ctx: AppContext): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await listChallengeStatus(ctx.db, ctx.config.llm));
  });
  return router;
}
