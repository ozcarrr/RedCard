import { useEffect, useState } from 'react';
import { getClubs } from '../api/endpoints.ts';
import type { Club } from '../api/types.ts';

/** The club list is small and static, so it is fetched once per page load and shared. */
let clubsPromise: Promise<Club[]> | null = null;

export function loadClubs(): Promise<Club[]> {
  if (!clubsPromise) {
    clubsPromise = getClubs().catch((err: unknown) => {
      clubsPromise = null;
      throw err;
    });
  }
  return clubsPromise;
}

export function useClubs(): { clubs: Club[]; byId: Map<number, Club> } {
  const [clubs, setClubs] = useState<Club[]>([]);
  useEffect(() => {
    let alive = true;
    loadClubs()
      .then((c) => {
        if (alive) setClubs(c);
      })
      .catch(() => {
        // Non-critical: callers fall back to ids.
      });
    return () => {
      alive = false;
    };
  }, []);
  return { clubs, byId: new Map(clubs.map((c) => [c.id, c])) };
}
