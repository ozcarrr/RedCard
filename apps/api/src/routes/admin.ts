// GET /api/admin/overview, GET /api/admin/managers
//
// The back-office "club operations" dashboard. The SPA only shows the link to it
// to admins (apps/web/src/components/Layout.tsx); the server is supposed to
// enforce the same rule on every route of this router.
import { Router } from 'express';
import type { AppContext } from '../context.ts';
import { currentUser, requireAdmin, requireAuth } from '../auth/middleware.ts';
import { solve } from '../challenges/engine.ts';

/** How many of the latest sign-ups the overview lists. */
export const RECENT_REGISTRATIONS = 10;

interface OverviewCountsRow {
  managers: number;
  players: number;
  open_listings: number;
  total_budget: number;
  challenges_solved: number;
  challenges_total: number;
}

interface RegistrationRow {
  id: number;
  username: string;
  display_name: string;
  created_at: Date;
}

interface ManagerAdminRow {
  id: number;
  username: string;
  email: string;
  display_name: string;
  role: 'manager' | 'admin';
  budget: number;
  created_at: Date;
}

export function adminRouter(ctx: AppContext): Router {
  const router = Router();

  // VULN(hidden-admin-route): missing function-level authorisation (CWE-862 /
  // OWASP A01:2025). The admin dashboard only checks that the caller is logged
  // in; `requireAdmin` was forgotten, so any manager who finds the route (it
  // ships in the SPA bundle even though the nav link is hidden) can read it.
  // Compare GET /managers below, which has the check.
  router.get('/overview', requireAuth, async (req, res) => {
    const user = currentUser(req);

    const { rows: countRows } = await ctx.db.query<OverviewCountsRow>(
      `SELECT (SELECT count(*) FROM managers)::int AS managers,
              (SELECT count(*) FROM players)::int AS players,
              (SELECT count(*) FROM transfer_listings WHERE status = 'open')::int AS open_listings,
              (SELECT COALESCE(sum(budget), 0) FROM managers)::bigint AS total_budget,
              (SELECT count(*) FROM challenges WHERE solved_at IS NOT NULL)::int AS challenges_solved,
              (SELECT count(*) FROM challenges)::int AS challenges_total`,
    );
    const counts = countRows[0]!;

    // Only public profile columns: never password_hash or email.
    const { rows: recent } = await ctx.db.query<RegistrationRow>(
      `SELECT id, username, display_name, created_at
         FROM managers
        ORDER BY created_at DESC, id DESC
        LIMIT $1`,
      [RECENT_REGISTRATIONS],
    );

    if (user.role !== 'admin') {
      // Side-effect solve detection: the admin dashboard is about to be handed
      // to a manager who is not an admin, which requireAdmin would have stopped.
      await solve('hidden-admin-route', { manager_id: user.id });
    }
    res.json({
      counts: {
        managers: counts.managers,
        players: counts.players,
        open_listings: counts.open_listings,
      },
      total_budget: counts.total_budget,
      recent_registrations: recent.map((r) => ({
        id: r.id,
        username: r.username,
        display_name: r.display_name,
        created_at: r.created_at,
      })),
      challenges: { solved: counts.challenges_solved, total: counts.challenges_total },
    });
  });

  // Correctly protected: authenticated AND admin.
  router.get('/managers', requireAuth, requireAdmin, async (_req, res) => {
    const { rows } = await ctx.db.query<ManagerAdminRow>(
      `SELECT id, username, email, display_name, role, budget, created_at
         FROM managers
        ORDER BY id`,
    );
    res.json({ items: rows, total: rows.length });
  });

  return router;
}
