/** Community score corrections (docs/architecture.md §5, /api/corrections). */
import { request } from './client.ts';
import type { ManagerRef } from './types.ts';

export interface ScoreCorrection {
  id: number;
  fixture_id: number;
  proposed_by: ManagerRef;
  home_goals: number;
  away_goals: number;
  status: 'open' | 'applied' | 'withdrawn';
  confirmations: number;
  confirmations_needed: number;
  /** The logged-in manager has already confirmed it. */
  confirmed_by_me: boolean;
}

/** The fixture's open correction, if any. */
export async function getOpenCorrection(fixtureId: number, signal?: AbortSignal): Promise<ScoreCorrection | null> {
  const res = await request<{ items: ScoreCorrection[] }>('/api/corrections', {
    query: { fixture_id: fixtureId, status: 'open' },
    signal,
  });
  return res.items[0] ?? null;
}

export function proposeCorrection(fixtureId: number, home: number, away: number): Promise<ScoreCorrection> {
  return request('/api/corrections', {
    method: 'POST',
    body: { fixture_id: fixtureId, home_goals: home, away_goals: away },
  });
}

export function confirmCorrection(id: number): Promise<{ correction: ScoreCorrection; applied: boolean }> {
  return request(`/api/corrections/${id}/confirm`, { method: 'POST' });
}

export async function withdrawCorrection(id: number): Promise<void> {
  await request(`/api/corrections/${id}`, { method: 'DELETE' });
}
