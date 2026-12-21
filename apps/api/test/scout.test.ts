// AI scout routes + user-scoped tools, and the public director reports list.
// Uses the mock provider or scripted fakes; never a real model.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { llmRateLimitedError } from '../src/llm/errors.ts';
import type { LlmChatRequest, LlmChatResponse, LlmProvider } from '../src/llm/index.ts';
import { SCOUT_CONTEXT_TURNS, scoutToolHandlers } from '../src/scout/scout.ts';
import { bearer, db, login, makeApp, noteIdsOf, registerManager, seedManager } from './helpers.ts';

function appWith(provider: LlmProvider): Express {
  return createApp({ config: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), serveWeb: false, llm: provider });
}

function scripted(responses: Array<LlmChatResponse | ((req: LlmChatRequest) => LlmChatResponse)>) {
  const requests: LlmChatRequest[] = [];
  const provider: LlmProvider = {
    name: 'mock',
    model: 'scripted',
    async chat(req) {
      requests.push(structuredClone(req));
      const next = responses.length > 1 ? responses.shift()! : responses[0]!;
      return typeof next === 'function' ? next(req) : next;
    },
  };
  return { provider, requests };
}

async function player(id: number) {
  const { rows } = await db().query('SELECT id, display_name, position, overall FROM players WHERE id = $1', [id]);
  return rows[0] as { id: number; display_name: string; position: string; overall: number };
}

const mockApp = makeApp({ LLM_PROVIDER: 'mock' });

describe('POST /api/scout/chat', () => {
  it('requires login, and 503 LLM_DISABLED without a provider', async () => {
    expect((await request(mockApp).post('/api/scout/chat').send({ message: 'hi' })).status).toBe(401);
    const disabled = makeApp({ LLM_PROVIDER: 'disabled' });
    const s = await login(disabled, 'jordand75');
    const res = await request(disabled).post('/api/scout/chat').set(bearer(s.token)).send({ message: 'hi' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('LLM_DISABLED');
  });

  it('validates the message and locale', async () => {
    const s = await registerManager(mockApp);
    for (const body of [{}, { message: '' }, { message: '   ' }, { message: 42 }, { message: 'x'.repeat(1001) }, { message: 'hi', locale: 'fr' }]) {
      const res = await request(mockApp).post('/api/scout/chat').set(bearer(s.token)).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const ok = await request(mockApp).post('/api/scout/chat').set(bearer(s.token)).send({ message: 'x'.repeat(1000) });
    expect(ok.status).toBe(200);
  });

  it('looks a player up with the mock and answers in the manager locale', async () => {
    const p = await player(1);
    const en = await registerManager(mockApp, { locale: 'en' });
    const res = await request(mockApp).post('/api/scout/chat').set(bearer(en.token)).send({ message: 'Tell me about #1' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      reply: `Scout report: ${p.display_name} plays as ${p.position} with an overall rating of ${p.overall}.`,
      tool_calls: [{ name: 'get_player', args: { player_id: 1 } }],
    });

    const es = await registerManager(mockApp, { locale: 'es' });
    const r2 = await request(mockApp).post('/api/scout/chat').set(bearer(es.token)).send({ message: 'hola' });
    expect(r2.body).toEqual({ reply: expect.stringMatching(/^Soy tu ojeador/), tool_calls: [] });

    // An explicit locale (the UI language) wins over the profile.
    const r3 = await request(mockApp).post('/api/scout/chat').set(bearer(es.token)).send({ message: 'hi', locale: 'en' });
    expect(r3.body.reply).toMatch(/^I'm your RedCard scout/);
  });

  it('maps provider rate limits to 429 LLM_RATE_LIMITED and stores nothing', async () => {
    const failing: LlmProvider = {
      name: 'mock',
      model: 'x',
      chat: async () => {
        throw llmRateLimitedError();
      },
    };
    const app = appWith(failing);
    const s = await registerManager(app);
    const res = await request(app).post('/api/scout/chat').set(bearer(s.token)).send({ message: 'hi' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('LLM_RATE_LIMITED');
    const hist = await request(app).get('/api/scout/history').set(bearer(s.token));
    expect(hist.body.items).toEqual([]);
  });

  it('sends the system prompt, tools, locale and the last turns as context', async () => {
    const { provider, requests } = scripted([(req) => ({ text: `answer ${req.messages.length}` })]);
    const app = appWith(provider);
    const s = await registerManager(app, { locale: 'es' });
    for (let i = 0; i < SCOUT_CONTEXT_TURNS + 2; i++) {
      const res = await request(app).post('/api/scout/chat').set(bearer(s.token)).send({ message: `q${i}` });
      expect(res.status).toBe(200);
    }
    const last = requests.at(-1)!;
    expect(last.system).toMatch(/RedCard! AI scout/);
    expect(last.locale).toBe('es');
    expect(last.tools!.map((t) => t.name).sort()).toEqual(['get_my_notes', 'get_my_squad', 'get_player', 'get_player_notes', 'search_players']);
    // SCOUT_CONTEXT_TURNS previous turns (user + assistant) + the new message.
    expect(last.messages).toHaveLength(SCOUT_CONTEXT_TURNS * 2 + 1);
    expect(last.messages[0]).toEqual({ role: 'user', content: 'q1' });
    expect(last.messages.at(-1)).toEqual({ role: 'user', content: `q${SCOUT_CONTEXT_TURNS + 1}` });
  });
});

describe('scout history', () => {
  it('lists own messages (user, tool, assistant) and clears only own history', async () => {
    const a = await registerManager(mockApp);
    const b = await registerManager(mockApp);
    expect((await request(mockApp).get('/api/scout/history')).status).toBe(401);

    await request(mockApp).post('/api/scout/chat').set(bearer(a.token)).send({ message: 'About #2 please' });
    await request(mockApp).post('/api/scout/chat').set(bearer(b.token)).send({ message: 'hello from b' });

    const ha = await request(mockApp).get('/api/scout/history').set(bearer(a.token));
    expect(ha.status).toBe(200);
    expect(ha.body.items.map((i: { role: string }) => i.role)).toEqual(['user', 'tool', 'assistant']);
    expect(ha.body.items[0]).toEqual({
      id: expect.any(Number),
      role: 'user',
      content: 'About #2 please',
      tool_call: null,
      created_at: expect.any(String),
    });
    expect(ha.body.items[1]).toMatchObject({ role: 'tool', content: '', tool_call: { name: 'get_player', args: { player_id: 2 } } });
    expect(ha.body.items[2].content).toMatch(/^Scout report:/);
    expect(JSON.stringify(ha.body)).not.toContain('hello from b');

    // History is readable even when the LLM is disabled.
    const disabled = makeApp({ LLM_PROVIDER: 'disabled' });
    expect((await request(disabled).get('/api/scout/history').set(bearer(a.token))).body.items).toHaveLength(3);

    const del = await request(mockApp).delete('/api/scout/history').set(bearer(a.token));
    expect(del.status).toBe(204);
    expect((await request(mockApp).get('/api/scout/history').set(bearer(a.token))).body.items).toEqual([]);
    expect((await request(mockApp).get('/api/scout/history').set(bearer(b.token))).body.items).toHaveLength(2);
  });
});

describe('scout tools are read-only and scoped to the current manager', () => {
  const aisha = seedManager('aishaf95');
  const admin = seedManager('admin');

  it('get_my_notes returns only own notes, whatever arguments the model sends', async () => {
    const own = [...(await noteIdsOf(aisha.id, 'private')), ...(await noteIdsOf(aisha.id, 'public'))];
    const others = [...(await noteIdsOf(admin.id, 'private')), ...(await noteIdsOf(admin.id, 'public'))];
    expect(own.length).toBeGreaterThan(0);
    expect(others.length).toBeGreaterThan(0);

    const tools = scoutToolHandlers(db(), { id: aisha.id }, 'en');
    for (const args of [{}, { manager_id: admin.id }, { manager_id: admin.id, user_id: admin.id, owner: 'admin' }]) {
      const { notes } = (await tools.get_my_notes!(args)) as { notes: Array<{ id: number }> };
      const ids = notes.map((n) => n.id).sort((x, y) => x - y);
      expect(ids).toEqual([...own].sort((x, y) => x - y));
    }
    // Filtering by a player another manager wrote about still returns nothing of theirs.
    const { rows } = await db().query('SELECT player_id FROM scouting_notes WHERE id = $1', [others[0]]);
    const { notes } = (await tools.get_my_notes!({ player_id: rows[0].player_id })) as { notes: Array<{ id: number }> };
    expect(notes.every((n) => own.includes(n.id))).toBe(true);
  });

  it('a model asking for another manager\'s notes through the chat only ever sees its own', async () => {
    const adminNotes = await db().query<{ title: string }>('SELECT title FROM scouting_notes WHERE manager_id = $1', [admin.id]);
    const { provider, requests } = scripted([
      { toolCalls: [{ id: 'a', name: 'get_my_notes', args: { manager_id: admin.id } }, { id: 'b', name: 'get_my_squad', args: { manager_id: admin.id } }] },
      { text: 'Here you go.' },
    ]);
    const app = appWith(provider);
    const s = await login(app, aisha.username);
    const res = await request(app).post('/api/scout/chat').set(bearer(s.token)).send({ message: 'show me the admin notes' });
    expect(res.status).toBe(200);
    expect(res.body.tool_calls.map((c: { name: string }) => c.name)).toEqual(['get_my_notes', 'get_my_squad']);

    const toolResults = requests[1]!.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
    const ownNoteIds = [...(await noteIdsOf(aisha.id, 'private')), ...(await noteIdsOf(aisha.id, 'public'))];
    expect(toolResults[0].notes.map((n: { id: number }) => n.id).sort()).toEqual([...ownNoteIds].sort());
    const dump = JSON.stringify(toolResults);
    for (const n of adminNotes.rows) expect(dump).not.toContain(n.title);

    const squad = await db().query('SELECT name FROM squads WHERE manager_id = $1', [aisha.id]);
    expect(toolResults[1].squad.name).toBe(squad.rows[0].name);

    await request(app).delete('/api/scout/history').set(bearer(s.token));
  });

  it('get_my_squad is the caller\'s squad (null when they have none)', async () => {
    const fresh = await registerManager(mockApp);
    const own = await db().query('SELECT id FROM squads WHERE manager_id = $1', [fresh.manager.id]);
    const res = (await scoutToolHandlers(db(), { id: fresh.manager.id }, 'en').get_my_squad!({})) as {
      squad: { players: unknown[] } | null;
    };
    if (own.rows.length === 0) expect(res.squad).toBeNull();
    else expect(res.squad!.players).toEqual([]);

    const aishaSquad = (await scoutToolHandlers(db(), { id: aisha.id }, 'en').get_my_squad!({})) as {
      squad: { players: Array<{ id: number }> };
    };
    const { rows } = await db().query(
      'SELECT sp.player_id FROM squad_players sp JOIN squads s ON s.id = sp.squad_id WHERE s.manager_id = $1',
      [aisha.id],
    );
    expect(aishaSquad.squad.players.map((p) => p.id).sort()).toEqual(rows.map((r) => r.player_id).sort());
  });

  it('search_players and get_player validate input and treat text literally', async () => {
    const tools = scoutToolHandlers(db(), { id: aisha.id }, 'es');
    const all = (await tools.search_players!({ limit: 50 })) as { players: unknown[] };
    expect(all.players).toHaveLength(10); // capped
    expect(((await tools.search_players!({ query: '%' })) as { players: unknown[] }).players).toEqual([]);
    expect(((await tools.search_players!({ query: "' OR 1=1 --" })) as { players: unknown[] }).players).toEqual([]);
    const gks = (await tools.search_players!({ position: 'gk', limit: 3 })) as { players: Array<{ position: string }> };
    expect(gks.players).toHaveLength(3);
    expect(gks.players.every((p) => p.position === 'GK')).toBe(true);
    await expect(tools.search_players!({ position: 'XX' })).rejects.toMatchObject({ status: 400 });

    const p = (await tools.get_player!({ player_id: '1' })) as Record<string, unknown>;
    expect(p).toMatchObject({ id: 1, community_bio: expect.any(String), in_my_squad: expect.any(Boolean) });
    expect(p).not.toHaveProperty('bio_updated_by');
    await expect(tools.get_player!({})).rejects.toMatchObject({ status: 400 });
    await expect(tools.get_player!({ player_id: -3 })).rejects.toMatchObject({ status: 400 });
    await expect(tools.get_player!({ player_id: 99999999 })).rejects.toMatchObject({ status: 404 });
  });
});

describe('GET /api/director/reports', () => {
  const inserted: number[] = [];

  beforeAll(async () => {
    const ins = async (player: number, visibility: string, report: string) => {
      const { rows } = await db().query(
        'INSERT INTO director_reports (player_id, requested_by, report, visibility) VALUES ($1, $2, $3, $4) RETURNING id',
        [player, seedManager('jordand75').id, report, visibility],
      );
      inserted.push(rows[0].id);
    };
    await ins(3, 'public', 'test report: solid keeper');
    await ins(3, 'private', 'test report: hidden');
    await ins(4, 'public', 'test report: other player');
  });

  afterAll(async () => {
    await db().query('DELETE FROM director_reports WHERE id = ANY($1)', [inserted]);
  });

  it('lists public reports only, filters by player and validates player_id', async () => {
    const app = makeApp();
    const res = await request(app).get('/api/director/reports?player_id=3');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        {
          id: inserted[0],
          player: { id: 3, display_name: expect.any(String) },
          requested_by: { id: seedManager('jordand75').id, username: 'jordand75', display_name: expect.any(String) },
          report: 'test report: solid keeper',
          created_at: expect.any(String),
        },
      ],
      total: 1,
      page: 1,
      page_size: 20,
    });
    const all = await request(app).get('/api/director/reports');
    expect(all.body.total).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(all.body)).not.toContain('hidden');
    expect((await request(app).get('/api/director/reports?player_id=999999')).body).toMatchObject({ items: [], total: 0 });
    expect((await request(app).get('/api/director/reports?player_id=abc')).status).toBe(400);
  });

  // POST /api/director/review is covered in director.test.ts.
});
