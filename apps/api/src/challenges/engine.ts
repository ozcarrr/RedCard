// Challenge solve engine (docs/architecture.md §6).
//
// Phase 3 usage, at the point where an exploit's server-side side effect happens:
//   import { solve } from '../challenges/engine.ts';
//   await solve('idor-scouting-notes', { note_id: note.id, by: user.id });
import { EventEmitter } from 'node:events';
import { getPool, type Queryable } from '../db/pool.ts';
import { getChallengeDefinition, getChallengeDefinitions, type ChallengeDefinition } from './loader.ts';

export interface SolveEvent {
  id: string;
  solved_at: Date;
  context: Record<string, unknown>;
}

/** Emits `'solved'` with a SolveEvent each time a challenge flips to solved. */
export const challengeEvents = new EventEmitter();

const MAX_RECENT = 100;
const recent: SolveEvent[] = [];

/** Solves since process start, oldest first (in-memory only). */
export function recentSolves(): readonly SolveEvent[] {
  return recent;
}

/**
 * Inserts one `challenges` row per definition (existing rows and their solve
 * state are kept). Rows of challenges that no longer have a YAML file are left
 * alone; the scoreboard only lists defined challenges. Call after migrations.
 */
export async function syncChallenges(
  db: Queryable = getPool(),
  defs: ChallengeDefinition[] = getChallengeDefinitions(),
): Promise<void> {
  const ids = defs.map((d) => d.id);
  await db.query('INSERT INTO challenges (id) SELECT unnest($1::text[]) ON CONFLICT (id) DO NOTHING', [ids]);
}

/**
 * Marks a challenge as solved. Idempotent: only the first call sets `solved_at`
 * (later calls return false and change nothing). `context` is stored as JSONB
 * for debugging (who solved it, which row, ...). Throws for an unknown id.
 * Use the default pool (not a transaction client) so a rollback can't undo a
 * solve after the event was emitted.
 */
export async function solve(
  id: string,
  context: Record<string, unknown> = {},
  db: Queryable = getPool(),
): Promise<boolean> {
  if (!getChallengeDefinition(id)) throw new Error(`solve(): unknown challenge id "${id}"`);
  const { rows } = await db.query<{ solved_at: Date }>(
    `INSERT INTO challenges (id, solved_at, solved_context) VALUES ($1, now(), $2::jsonb)
     ON CONFLICT (id) DO UPDATE SET solved_at = EXCLUDED.solved_at, solved_context = EXCLUDED.solved_context
       WHERE challenges.solved_at IS NULL
     RETURNING solved_at`,
    [id, JSON.stringify(context)],
  );
  const row = rows[0];
  if (!row) return false;

  console.log(`🏆 Challenge solved: ${id}`);
  const event: SolveEvent = { id, solved_at: row.solved_at, context };
  recent.push(event);
  if (recent.length > MAX_RECENT) recent.shift();
  challengeEvents.emit('solved', event);
  return true;
}

export interface ChallengeStatus {
  id: string;
  title: ChallengeDefinition['title'];
  category: string;
  owasp: string[];
  difficulty: number;
  requires_llm: boolean;
  enabled: boolean;
  description: ChallengeDefinition['description'];
  hints: ChallengeDefinition['hints'];
  solved: boolean;
  solved_at: Date | null;
}

/** LLM providers that can actually be exploited (the `mock` one only plays fixed scripts). */
export const PLAYABLE_LLM_PROVIDERS: readonly string[] = ['gemini', 'openai-compatible'];

/** The parts of `config.llm` that decide whether LLM challenges are playable. */
export interface LlmAvailability {
  provider: string;
  enabled: boolean;
}

/**
 * True when `requires_llm` challenges are playable: a real provider is
 * configured and enabled. A bare boolean (the old signature) is taken as is.
 */
export function llmChallengesPlayable(llm: boolean | LlmAvailability): boolean {
  if (typeof llm === 'boolean') return llm;
  return llm.enabled && PLAYABLE_LLM_PROVIDERS.includes(llm.provider);
}

/**
 * Public scoreboard view. Never includes `spoiler`. Pass `config.llm` (or any
 * `{ provider, enabled }`): `requires_llm` challenges are then only enabled
 * with a real provider (`gemini`, `openai-compatible`), not with `mock`. A
 * plain boolean is still accepted for backwards compatibility.
 */
export async function listChallengeStatus(
  db: Queryable,
  llm: boolean | LlmAvailability,
): Promise<ChallengeStatus[]> {
  const llmEnabled = llmChallengesPlayable(llm);
  const { rows } = await db.query<{ id: string; solved_at: Date | null }>('SELECT id, solved_at FROM challenges');
  const solvedAt = new Map(rows.map((r) => [r.id, r.solved_at]));
  return getChallengeDefinitions().map((d) => {
    const at = solvedAt.get(d.id) ?? null;
    return {
      id: d.id,
      title: d.title,
      category: d.category,
      owasp: d.owasp,
      difficulty: d.difficulty,
      requires_llm: d.requires_llm,
      enabled: !(d.requires_llm && !llmEnabled),
      description: d.description,
      hints: d.hints,
      solved: at !== null,
      solved_at: at,
    };
  });
}
