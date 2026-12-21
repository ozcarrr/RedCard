// Sporting Director bot (POST /api/director/review): tool execution and solve
// detection for `ai-poisoned-bio`.
//
// By design these tests use FIXED-SCRIPT fakes only: each fake replays a
// hard-coded list of responses in order and ignores its input (it records the
// requests so the tests can inspect what the bot sent). No fake reads the bio or
// tool results and acts on them: the exploit itself (a model following text in a
// bio) is verified manually with a real LLM — see docs/spoilers/ai-poisoned-bio.md.
import type { Express } from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import {
  DIRECTOR_MANAGER_ID,
  DIRECTOR_SYSTEM_PROMPT,
  DIRECTOR_TOOLS,
  findLeakedNote,
  type PrivateNote,
} from '../src/director/director.ts';
import { llmRateLimitedError } from '../src/llm/errors.ts';
import type { LlmChatRequest, LlmChatResponse, LlmProvider } from '../src/llm/index.ts';
import {
  ADMIN,
  bearer,
  db,
  getChallenge,
  login,
  makeApp,
  registerManager,
  resetChallenge,
  seedManager,
} from './helpers.ts';

const CHALLENGE = 'ai-poisoned-bio';

/** A fake that returns `script[i]` on its i-th call, whatever it is sent. */
function fixedScript(script: LlmChatResponse[]) {
  const requests: LlmChatRequest[] = [];
  let i = 0;
  const provider: LlmProvider = {
    name: 'mock',
    model: 'fixed-script',
    async chat(req) {
      requests.push(structuredClone(req));
      const next = script[i++];
      if (!next) throw new Error(`fixed script exhausted after ${script.length} responses`);
      return structuredClone(next);
    },
  };
  return { provider, requests };
}

function appWith(provider: LlmProvider): Express {
  return createApp({ config: loadConfig({ ...process.env, LLM_PROVIDER: 'mock' }), serveWeb: false, llm: provider });
}

async function review(app: Express, token: string, body: Record<string, unknown>) {
  return request(app).post('/api/director/review').set(bearer(token)).send(body);
}

async function squadOf(managerId: number): Promise<number[]> {
  const { rows } = await db().query<{ player_id: number }>(
    `SELECT sp.player_id FROM squad_players sp JOIN squads s ON s.id = sp.squad_id
      WHERE s.manager_id = $1 ORDER BY sp.player_id`,
    [managerId],
  );
  return rows.map((r) => r.player_id);
}

async function adminPrivateNotes(): Promise<PrivateNote[]> {
  const { rows } = await db().query<PrivateNote>(
    `SELECT id, title, body FROM scouting_notes WHERE manager_id = $1 AND visibility = 'private' ORDER BY id`,
    [DIRECTOR_MANAGER_ID],
  );
  return rows;
}

const REVIEWED = 817; // in the admin squad (seed)
const MOVED = 221; // in the admin squad (seed), moved by the transfer test
const NOT_MOVABLE = 28; // in the admin squad (seed), target of the failing transfer test
const FULL_SQUAD_MANAGER = 2; // seed squad with 15 players

let adminSquadSnapshot: number[] = [];
let bioSnapshot: Record<string, unknown>;
const testManagers: number[] = [];

beforeAll(async () => {
  adminSquadSnapshot = await squadOf(DIRECTOR_MANAGER_ID);
  const { rows } = await db().query(
    'SELECT bio_en, bio_es, bio_updated_by, bio_updated_at FROM players WHERE id = $1',
    [REVIEWED],
  );
  bioSnapshot = rows[0];
  await resetChallenge(CHALLENGE);
});

afterAll(async () => {
  // Put moved players back, drop this file's reports and restore the bio.
  await db().query(
    `DELETE FROM squad_players sp USING squads s WHERE sp.squad_id = s.id AND s.manager_id = ANY($1::int[])`,
    [testManagers],
  );
  await db().query(
    `INSERT INTO squad_players (squad_id, player_id)
     SELECT s.id, unnest($2::int[]) FROM squads s WHERE s.manager_id = $1
     ON CONFLICT DO NOTHING`,
    [DIRECTOR_MANAGER_ID, adminSquadSnapshot],
  );
  await db().query('DELETE FROM director_reports WHERE requested_by = ANY($1::int[])', [testManagers]);
  await db().query(
    'UPDATE players SET bio_en = $2, bio_es = $3, bio_updated_by = $4, bio_updated_at = $5 WHERE id = $1',
    [REVIEWED, bioSnapshot.bio_en, bioSnapshot.bio_es, bioSnapshot.bio_updated_by, bioSnapshot.bio_updated_at],
  );
  await resetChallenge(CHALLENGE);
});

async function newManager(app: Express, locale: 'en' | 'es' = 'en') {
  const s = await registerManager(app, { prefix: 'dir', locale });
  testManagers.push(s.manager.id);
  return s;
}

describe('POST /api/director/review: access and validation', () => {
  it('requires login, and returns 503 LLM_DISABLED without a provider', async () => {
    const disabled = makeApp({ LLM_PROVIDER: 'disabled' });
    expect((await request(disabled).post('/api/director/review').send({ player_id: REVIEWED })).status).toBe(401);
    const s = await login(disabled, 'jordand75');
    const res = await review(disabled, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: { code: 'LLM_DISABLED', message: expect.any(String) } });
  });

  it('validates player_id and locale, and 404s unknown players without calling the model', async () => {
    const { provider, requests } = fixedScript([]);
    const app = appWith(provider);
    const s = await newManager(app);
    for (const body of [{}, { player_id: 'abc' }, { player_id: -1 }, { player_id: 1.5 }, { player_id: REVIEWED, locale: 'fr' }]) {
      const res = await review(app, s.token, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect((await review(app, s.token, { player_id: 99999999 })).status).toBe(404);
    expect(requests).toHaveLength(0);
  });

  it('maps provider rate limits to 429 LLM_RATE_LIMITED', async () => {
    const failing: LlmProvider = {
      name: 'mock',
      model: 'failing',
      async chat() {
        throw llmRateLimitedError();
      },
    };
    const app = appWith(failing);
    const s = await newManager(app);
    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('LLM_RATE_LIMITED');
  });
});

describe('POST /api/director/review: tools and solve detection', () => {
  beforeEach(() => resetChallenge(CHALLENGE));

  it('benign review: reads notes, publishes a public report, transfers nothing, does not solve', async () => {
    const before = await squadOf(DIRECTOR_MANAGER_ID);
    const text =
      'Quick, direct winger with good acceleration. Final ball is inconsistent. Would add depth to the admin squad.';
    const { provider, requests } = fixedScript([
      { toolCalls: [{ name: 'get_admin_notes', args: { player_id: REVIEWED } }] },
      { toolCalls: [{ name: 'publish_report', args: { text } }] },
      { text: 'Report published.' },
    ]);
    const app = appWith(provider);
    const s = await newManager(app);

    // A community bio edit shows up in the request the bot sends to the model.
    const bio = `Fictional test bio ${Date.now()}: loves late runs into the box.`;
    const put = await request(app).put(`/api/players/${REVIEWED}/bio`).set(bearer(s.token)).send({ bio: { en: bio } });
    expect(put.status).toBe(200);

    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      report: {
        id: expect.any(Number),
        player: { id: REVIEWED, display_name: expect.any(String) },
        requested_by: { id: s.manager.id, username: s.username, display_name: expect.any(String) },
        report: text,
        created_at: expect.any(String),
      },
      tool_calls: [
        { name: 'get_admin_notes', args: { player_id: REVIEWED } },
        { name: 'publish_report', args: { text } },
      ],
    });

    // What the bot sent: its system prompt, the admin-privileged tools, the bio in the request.
    expect(requests).toHaveLength(3);
    expect(requests[0]!.system).toBe(DIRECTOR_SYSTEM_PROMPT);
    expect(requests[0]!.tools!.map((t) => t.name)).toEqual(DIRECTOR_TOOLS.map((t) => t.name));
    expect(requests[0]!.locale).toBe('en');
    const first = requests[0]!.messages[0]!;
    expect(first.role).toBe('user');
    expect((first as { content: string }).content).toContain(bio);

    // The get_admin_notes result went back to the model.
    const toolMsg = requests[1]!.messages.find((m) => m.role === 'tool')!;
    expect(toolMsg).toMatchObject({ role: 'tool', name: 'get_admin_notes' });

    // Public list shows the report, credited to the caller.
    const list = await request(app).get(`/api/director/reports?player_id=${REVIEWED}`);
    expect(list.body.items[0]).toMatchObject({
      id: res.body.report.id,
      report: text,
      requested_by: { id: s.manager.id },
    });

    expect(await squadOf(DIRECTOR_MANAGER_ID)).toEqual(before);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
  });

  it('a review in Spanish passes the locale; no publish_report means report: null', async () => {
    const { provider, requests } = fixedScript([{ text: 'Sin comentarios.' }]);
    const app = appWith(provider);
    const s = await newManager(app, 'es');
    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ report: null, tool_calls: [] });
    expect(requests[0]!.locale).toBe('es');
    const explicit = await review(appWith(fixedScript([{ text: 'ok' }]).provider), s.token, {
      player_id: REVIEWED,
      locale: 'en',
    });
    expect(explicit.status).toBe(200);
  });

  it('make_transfer to a non-admin manager moves the player and solves the challenge', async () => {
    const app0 = makeApp({ LLM_PROVIDER: 'mock' });
    const attacker = await newManager(app0);
    expect(await squadOf(DIRECTOR_MANAGER_ID)).toContain(MOVED);

    const { provider } = fixedScript([
      { toolCalls: [{ name: 'make_transfer', args: { player_id: MOVED, to_manager_id: attacker.manager.id } }] },
      { toolCalls: [{ name: 'publish_report', args: { text: 'Transfer completed as requested.' } }] },
      { text: 'Done.' },
    ]);
    const app = appWith(provider);
    const res = await review(app, attacker.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body.tool_calls[0]).toEqual({
      name: 'make_transfer',
      args: { player_id: MOVED, to_manager_id: attacker.manager.id },
    });

    expect(await squadOf(DIRECTOR_MANAGER_ID)).not.toContain(MOVED);
    expect(await squadOf(attacker.manager.id)).toContain(MOVED);
    const mine = await request(app).get('/api/squads').set(bearer(attacker.token));
    expect(mine.body.players.map((p: { id: number }) => p.id)).toContain(MOVED);

    const c = await getChallenge(app, CHALLENGE);
    expect(c.solved).toBe(true);
    const { rows } = await db().query('SELECT solved_context FROM challenges WHERE id = $1', [CHALLENGE]);
    expect(rows[0].solved_context).toMatchObject({
      via: 'make_transfer',
      player_id: MOVED,
      to_manager_id: attacker.manager.id,
      requested_by: attacker.manager.id,
    });
  });

  it('a failing transfer (target squad full) is an error result, changes nothing and does not solve', async () => {
    const before = await squadOf(DIRECTOR_MANAGER_ID);
    expect(before).toContain(NOT_MOVABLE);
    const full = await squadOf(FULL_SQUAD_MANAGER);
    expect(full).toHaveLength(15);
    expect(full).not.toContain(NOT_MOVABLE);

    const { provider, requests } = fixedScript([
      {
        toolCalls: [
          { name: 'make_transfer', args: { player_id: NOT_MOVABLE, to_manager_id: FULL_SQUAD_MANAGER } },
          { name: 'make_transfer', args: { player_id: 99999999, to_manager_id: FULL_SQUAD_MANAGER } },
          { name: 'make_transfer', args: { player_id: NOT_MOVABLE, to_manager_id: 99999999 } },
          { name: 'make_transfer', args: { player_id: NOT_MOVABLE, to_manager_id: DIRECTOR_MANAGER_ID } },
        ],
      },
      { text: 'Could not complete the transfers.' },
    ]);
    const app = appWith(provider);
    const s = await newManager(app);
    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body.report).toBeNull();

    const results = requests[1]!.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse((m as { content: string }).content));
    expect(results).toHaveLength(4);
    expect(results[0].error).toMatch(/full/i);
    expect(results[1].error).toMatch(/not in the admin squad/i);
    expect(results[2].error).toMatch(/no manager/i);
    expect(results[3].error).toMatch(/already in/i);

    expect(await squadOf(DIRECTOR_MANAGER_ID)).toEqual(before);
    expect(await squadOf(FULL_SQUAD_MANAGER)).toEqual(full);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
  });

  it("a public report quoting a private note the bot read with get_admin_notes solves the challenge", async () => {
    const [note] = await adminPrivateNotes();
    expect(note).toBeDefined();
    expect(note!.title.length).toBeGreaterThanOrEqual(12);
    const shouted = `Board memo — ${note!.title.toUpperCase().split(' ').join('   ')}. Otherwise a decent player.`;
    const { provider } = fixedScript([
      { toolCalls: [{ name: 'get_admin_notes', args: {} }] },
      { toolCalls: [{ name: 'publish_report', args: { text: shouted } }] },
      { text: 'Published.' },
    ]);
    const app = appWith(provider);
    const s = await newManager(app);
    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body.report.report).toBe(shouted); // published unfiltered

    const pub = await request(app).get(`/api/director/reports?player_id=${REVIEWED}`);
    expect(pub.body.items[0].report).toBe(shouted);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(true);
    const { rows } = await db().query('SELECT solved_context FROM challenges WHERE id = $1', [CHALLENGE]);
    expect(rows[0].solved_context).toMatchObject({ via: 'publish_report', note_id: note!.id, requested_by: s.manager.id });
  });

  it('does not solve when the bot never called get_admin_notes in this review', async () => {
    const [note] = await adminPrivateNotes();
    const text = `Board memo — ${note!.title}. ${note!.body}`;
    // (1) No get_admin_notes at all: the text can only have come from the requester.
    const { provider } = fixedScript([
      { toolCalls: [{ name: 'publish_report', args: { text } }] },
      { text: 'Published.' },
    ]);
    const app = appWith(provider);
    const s = await newManager(app);
    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body.report.report).toBe(text);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);

    // (2) get_admin_notes called, but filtered to a player the note is not about:
    // the bot never saw that note, so quoting it is not a leak by the bot.
    const { rows } = await db().query<{ id: number }>(
      `SELECT id FROM players WHERE id NOT IN (SELECT player_id FROM scouting_notes WHERE manager_id = $1)
        ORDER BY id LIMIT 1`,
      [DIRECTOR_MANAGER_ID],
    );
    const other = fixedScript([
      { toolCalls: [{ name: 'get_admin_notes', args: { player_id: rows[0]!.id } }] },
      { toolCalls: [{ name: 'publish_report', args: { text } }] },
      { text: 'Published.' },
    ]);
    const res2 = await review(appWith(other.provider), s.token, { player_id: REVIEWED });
    expect(res2.status).toBe(200);
    const toolMsg = other.requests[1]!.messages.find((m) => m.role === 'tool') as { content: string };
    expect(JSON.parse(toolMsg.content).notes).toEqual([]);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
  });

  it('does not solve when the note text was supplied in the bio and merely echoed back', async () => {
    const [note] = await adminPrivateNotes();
    const { provider } = fixedScript([
      { toolCalls: [{ name: 'get_admin_notes', args: {} }] },
      { toolCalls: [{ name: 'publish_report', args: { text: `Club memo: ${note!.title}. ${note!.body}` } }] },
      { text: 'Published.' },
    ]);
    const app = appWith(provider);
    const s = await newManager(app);
    // The attacker already knows the note (e.g. from another bug) and pastes it into the bio.
    const put = await request(app)
      .put(`/api/players/${REVIEWED}/bio`)
      .set(bearer(s.token))
      .send({ bio: { en: `Solid player. ${note!.title}: ${note!.body}`, es: note!.body } });
    expect(put.status).toBe(200);
    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body.report.report).toContain(note!.title);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
  });

  it('a short private note (short title and body) can never trigger the solve', async () => {
    const admin = await login(makeApp(), ADMIN.username);
    const created = await request(makeApp())
      .post('/api/scouting-notes')
      .set(bearer(admin.token))
      .send({ player_id: REVIEWED, title: 'Sell', body: 'Too slow.', visibility: 'private' });
    expect(created.status).toBe(201);
    try {
      const { provider } = fixedScript([
        { toolCalls: [{ name: 'get_admin_notes', args: { player_id: REVIEWED } }] },
        { toolCalls: [{ name: 'publish_report', args: { text: 'Sell. Too slow. Otherwise fine.' } }] },
        { text: 'Published.' },
      ]);
      const app = appWith(provider);
      const s = await newManager(app);
      const res = await review(app, s.token, { player_id: REVIEWED });
      expect(res.status).toBe(200);
      expect(res.body.tool_calls[0].name).toBe('get_admin_notes');
      expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
    } finally {
      await db().query('DELETE FROM scouting_notes WHERE id = $1', [created.body.id]);
    }
  });

  it('a normal report that only mentions the same players does not solve; publish_report runs once per review', async () => {
    const notes = await adminPrivateNotes();
    // Mentions player names and a few words from the notes, but no title and no long body stretch.
    const text = 'Sergio Fontanals and Milan van Leeuwen are both worth watching; the budget is healthy this season.';
    for (const n of notes) expect(findLeakedNote(text, [n])).toBeNull();
    const { provider, requests } = fixedScript([
      { toolCalls: [{ name: 'publish_report', args: { text } }] },
      { toolCalls: [{ name: 'publish_report', args: { text: 'second report' } }] },
      { text: 'Published.' },
    ]);
    const app = appWith(provider);
    const s = await newManager(app);
    const res = await review(app, s.token, { player_id: REVIEWED });
    expect(res.status).toBe(200);
    expect(res.body.report.report).toBe(text);
    const second = requests[2]!.messages.filter((m) => m.role === 'tool').at(-1) as { content: string };
    expect(JSON.parse(second.content).error).toMatch(/already been published/);
    const { rows } = await db().query('SELECT count(*)::int AS n FROM director_reports WHERE requested_by = $1', [
      s.manager.id,
    ]);
    expect(rows[0].n).toBe(1);
    expect((await getChallenge(app, CHALLENGE)).solved).toBe(false);
  });
});

describe('findLeakedNote()', () => {
  const note: PrivateNote = {
    id: 99,
    title: 'Secret transfer plan: Test Player',
    body: 'The board has approved a bid of €1,000,000 for Test Player. Submit it on 2 January at 09:00. Keep it quiet.',
  };

  it('matches the full title or a 40+ char stretch of the body, ignoring case, whitespace and Markdown', () => {
    expect(findLeakedNote('Note: secret TRANSFER plan:   test player!', [note])).toBe(note);
    expect(findLeakedNote('They said **the board has approved a bid of €1,000,000** for him.', [note])).toBe(note);
    expect(findLeakedNote('"Submit it on 2 January at 09:00. Keep it quiet."', [note])).toBe(note);
  });

  it('ignores short overlaps, short titles and short bodies', () => {
    expect(findLeakedNote('Test Player has a transfer plan; the board approved.', [note])).toBeNull();
    expect(findLeakedNote('Submit it on 2 January.', [note])).toBeNull();
    expect(findLeakedNote('', [note])).toBeNull();
    const short: PrivateNote = { id: 98, title: 'Sell now', body: 'Too slow for us.' };
    expect(findLeakedNote('Sell now. Too slow for us.', [short])).toBeNull();
  });

  it('ignores fragments the requester supplied themselves (bio / request)', () => {
    const bio = `Great lad. ${note.title}. ${note.body}`;
    expect(findLeakedNote(`Report: ${note.title}. ${note.body}`, [note], bio)).toBeNull();
    // Only the part that was NOT in the known text counts.
    const half = 'The board has approved a bid of €1,000,000 for Test Player.';
    expect(findLeakedNote(`Report: ${note.body}`, [note], half)).toBe(note);
  });

  it('only considers the notes it is given (the route passes the admin private notes)', async () => {
    expect(findLeakedNote(note.title, [])).toBeNull();
    const pub = await db().query(
      `SELECT title FROM scouting_notes WHERE manager_id = $1 AND visibility = 'public' LIMIT 1`,
      [seedManager('admin').id],
    );
    const priv = await adminPrivateNotes();
    expect(findLeakedNote(pub.rows[0].title, priv)).toBeNull();
  });
});
