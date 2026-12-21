import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';

describe('GET /api/health', () => {
  it('reports ok, db status and a disabled LLM when no key is set', async () => {
    const app = createApp({
      config: loadConfig({ LLM_PROVIDER: 'auto', GEMINI_API_KEY: '' }),
      checkDb: async () => true,
      serveWeb: false,
    });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'ok',
      name: 'RedCard!',
      llm: { provider: 'disabled', enabled: false },
      db: 'up',
    });
  });

  it('reports db down without failing', async () => {
    const app = createApp({ config: loadConfig({}), checkDb: async () => false, serveWeb: false });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.db).toBe('down');
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const app = createApp({ config: loadConfig({}), checkDb: async () => true, serveWeb: false });
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'No route for GET /api/does-not-exist' } });
  });
});

describe('LLM provider resolution', () => {
  it('auto resolves to gemini when a key is present', () => {
    const cfg = loadConfig({ LLM_PROVIDER: 'auto', GEMINI_API_KEY: 'test-key-not-real' });
    expect(cfg.llm.provider).toBe('gemini');
    expect(cfg.llm.enabled).toBe(true);
    expect(cfg.llm.gemini.model).toBe('gemini-3.5-flash-lite');
  });

  it('mock is always enabled; explicit gemini without key is not', () => {
    expect(loadConfig({ LLM_PROVIDER: 'mock' }).llm.enabled).toBe(true);
    const g = loadConfig({ LLM_PROVIDER: 'gemini' }).llm;
    expect(g.provider).toBe('gemini');
    expect(g.enabled).toBe(false);
  });
});
