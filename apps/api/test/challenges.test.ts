import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  challengeEvents,
  listChallengeStatus,
  llmChallengesPlayable,
  recentSolves,
  solve,
  type SolveEvent,
} from '../src/challenges/engine.ts';
import { loadConfig } from '../src/config.ts';
import { ChallengeValidationError, loadChallengeDefinitions, parseChallenge } from '../src/challenges/loader.ts';
import { db, getChallenge, makeApp, resetChallenge } from './helpers.ts';

const app = makeApp();
const STARTERS = ['idor-scouting-notes', 'sqli-player-search', 'ai-poisoned-bio'];
// Every committed challenge, in the loader's order (difficulty, then id). New challenges are picked up automatically.
const ALL_IDS = loadChallengeDefinitions().map((d) => d.id);
const byDifficultyThenId = (a: { difficulty: number; id: string }, b: { difficulty: number; id: string }) =>
  a.difficulty - b.difficulty || a.id.localeCompare(b.id);

describe('GET /api/challenges', () => {
  it('lists the starter challenges in difficulty order without spoilers', async () => {
    const res = await request(app).get('/api/challenges');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    const ids = res.body.map((c: { id: string }) => c.id);
    expect(ids).toEqual(ALL_IDS);
    for (const id of STARTERS) expect(ids).toContain(id);
    expect([...res.body].sort(byDifficultyThenId).map((c: { id: string }) => c.id)).toEqual(ids);
    for (const c of res.body) {
      expect(Object.keys(c).sort()).toEqual(
        ['category', 'description', 'difficulty', 'enabled', 'hints', 'id', 'owasp', 'requires_llm', 'solved', 'solved_at', 'title'].sort(),
      );
      expect(c.title).toEqual({ en: expect.any(String), es: expect.any(String) });
      expect(c.description).toEqual({ en: expect.any(String), es: expect.any(String) });
      expect(c.hints.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(c)).not.toContain('spoiler');
      expect(c.solved).toBe(false);
      expect(c.solved_at).toBeNull();
    }
  });

  it('disables LLM challenges when no LLM is configured', async () => {
    const off = await getChallenge(app, 'ai-poisoned-bio');
    expect(off).toMatchObject({ requires_llm: true, enabled: false });
    expect((await getChallenge(app, 'idor-scouting-notes')).enabled).toBe(true);
  });

  it('enables LLM challenges only with a real provider, not with the mock', async () => {
    const llmOf = (env: Record<string, string>) => loadConfig({ ...process.env, ...env }).llm;
    const mock = llmOf({ LLM_PROVIDER: 'mock' });
    const gemini = llmOf({ LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-key' });
    const compat = llmOf({
      LLM_PROVIDER: 'openai-compatible',
      OPENAI_COMPAT_BASE_URL: 'http://127.0.0.1:11434/v1',
      OPENAI_COMPAT_MODEL: 'test-model',
    });
    const geminiNoKey = llmOf({ LLM_PROVIDER: 'gemini', GEMINI_API_KEY: '' });

    expect(mock.enabled).toBe(true); // the mock runs (fixed scripts)…
    expect(llmChallengesPlayable(mock)).toBe(false); // …but can't be exploited
    expect(llmChallengesPlayable(gemini)).toBe(true);
    expect(llmChallengesPlayable(compat)).toBe(true);
    expect(llmChallengesPlayable(geminiNoKey)).toBe(false);
    expect(llmChallengesPlayable(llmOf({ LLM_PROVIDER: 'disabled' }))).toBe(false);

    const status = async (llm: Parameters<typeof listChallengeStatus>[1]) =>
      (await listChallengeStatus(db(), llm)).find((c) => c.id === 'ai-poisoned-bio')!;
    expect((await status(mock)).enabled).toBe(false);
    expect((await status(gemini)).enabled).toBe(true);
    expect((await status(compat)).enabled).toBe(true);
    // Non-LLM challenges are always enabled.
    expect((await listChallengeStatus(db(), mock)).find((c) => c.id === 'idor-scouting-notes')!.enabled).toBe(true);
    // Backwards-compatible boolean form.
    expect((await status(true)).enabled).toBe(true);
    expect((await status(false)).enabled).toBe(false);
  });

  it('db:reset synced one row per challenge', async () => {
    const { rows } = await db().query('SELECT id FROM challenges ORDER BY id');
    expect(rows.map((r) => r.id).sort()).toEqual([...ALL_IDS].sort());
  });
});

describe('solve()', () => {
  const ID = 'sqli-player-search';
  beforeAll(() => resetChallenge(ID));
  afterAll(() => resetChallenge(ID));

  it('is idempotent and shows up on the scoreboard', async () => {
    const events: SolveEvent[] = [];
    const listener = (e: SolveEvent) => events.push(e);
    challengeEvents.on('solved', listener);
    try {
      expect(await solve(ID, { by: 'test' })).toBe(true);
      const first = await getChallenge(app, ID);
      expect(first.solved).toBe(true);
      expect(first.solved_at).toEqual(expect.any(String));

      expect(await solve(ID, { by: 'again' })).toBe(false);
      const second = await getChallenge(app, ID);
      expect(second.solved_at).toBe(first.solved_at);

      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ id: ID, context: { by: 'test' } });
      expect(recentSolves().at(-1)?.id).toBe(ID);
      const { rows } = await db().query('SELECT solved_context FROM challenges WHERE id = $1', [ID]);
      expect(rows[0].solved_context).toEqual({ by: 'test' });
    } finally {
      challengeEvents.off('solved', listener);
    }
    expect((await getChallenge(app, 'idor-scouting-notes')).solved).toBe(false);
  });

  it('throws for unknown challenge ids', async () => {
    await expect(solve('no-such-challenge')).rejects.toThrow(/unknown challenge/);
  });
});

describe('challenge YAML loader', () => {
  const valid = `
id: demo-challenge
title: { en: "Demo", es: "Demo" }
category: injection
owasp: ["A05:2025"]
difficulty: 2
requires_llm: false
description: { en: "Do it", es: "Hazlo" }
hints:
  - { en: "Hint", es: "Pista" }
spoiler: docs/spoilers/demo-challenge.md
`;

  it('accepts a valid definition', () => {
    expect(parseChallenge(valid, 'demo-challenge.yaml')).toMatchObject({ id: 'demo-challenge', difficulty: 2 });
  });

  it('rejects invalid definitions loudly', () => {
    const bad: Array<[string, string]> = [
      [valid, 'other-name.yaml'],
      [valid.replace('difficulty: 2', 'difficulty: 7'), 'demo-challenge.yaml'],
      [valid.replace('category: injection', 'category: hacking'), 'demo-challenge.yaml'],
      [valid.replace('"A05:2025"', '"LLM01:2025"'), 'demo-challenge.yaml'],
      [valid.replace('es: "Pista"', 'es: ""'), 'demo-challenge.yaml'],
      [valid.replace('requires_llm: false', 'requires_llm: maybe'), 'demo-challenge.yaml'],
      [valid + 'flag: secret\n', 'demo-challenge.yaml'],
      ['id: [unclosed', 'demo-challenge.yaml'],
    ];
    for (const [src, file] of bad) {
      expect(() => parseChallenge(src, file)).toThrow(ChallengeValidationError);
    }
  });

  it('the committed challenges/*.yaml files are valid', () => {
    const defs = loadChallengeDefinitions();
    for (const id of STARTERS) expect(defs.map((d) => d.id)).toContain(id);
    expect([...defs].sort(byDifficultyThenId).map((d) => d.id)).toEqual(defs.map((d) => d.id));
    for (const d of defs) expect(d.spoiler).toBe(`docs/spoilers/${d.id}.md`);
  });
});
