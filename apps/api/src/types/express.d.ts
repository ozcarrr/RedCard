// Adds `req.user` (set by requireAuth) to Express' Request type.
import type { AuthUser } from '../auth/types.ts';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
