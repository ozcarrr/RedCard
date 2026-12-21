import { parseArgs } from 'node:util';
import { createApp } from './app.ts';
import { config } from './config.ts';
import { closePool, getPool } from './db/pool.ts';
import { getChallengeDefinitions } from './challenges/loader.ts';
import { syncChallenges } from './challenges/engine.ts';

// `--port=NNNN` overrides PORT (used by `npm run dev` to put the API on 3001).
const { values } = parseArgs({ options: { port: { type: 'string' } }, strict: false });
const port = typeof values.port === 'string' ? Number.parseInt(values.port, 10) : config.port;

// Listens on all interfaces *inside* the container; docker compose publishes
// it on 127.0.0.1 only. When running on the host (npm run dev / start) we bind
// to 127.0.0.1 so the vulnerable app is never exposed on the LAN.
// REDCARD_HOST overrides this on purpose (a generic HOST variable, which many
// shells and tools set, must not silently move the app onto the network).
const host =
  process.env.REDCARD_HOST?.trim() || (process.env.RUNNING_IN_DOCKER === '1' ? '0.0.0.0' : '127.0.0.1');

// Load and validate challenges/*.yaml first: a broken definition stops the server.
let challengeCount: number;
try {
  challengeCount = getChallengeDefinitions().length;
} catch (err) {
  console.error(`[server] ${(err as Error).message}`);
  process.exit(1);
}
try {
  await syncChallenges(getPool());
  console.log(`[server] ${challengeCount} challenges loaded`);
} catch (err) {
  // e.g. the database is not up or not migrated yet. Solving still works later
  // (solve() upserts its row) and the scoreboard reads definitions from YAML.
  console.warn(`[server] could not sync challenges to the database: ${(err as Error).message}`);
}

const app = createApp();
const server = app.listen(port, host, (err?: Error) => {
  if (err) {
    console.error('[server] failed to start:', err.message);
    process.exit(1);
  }
  console.log(`[server] RedCard! API listening on http://${host}:${port} (env=${config.nodeEnv})`);
  console.log(
    `[server] LLM provider: ${config.llm.provider} (${config.llm.enabled ? 'enabled' : 'AI challenges disabled'})`,
  );
  console.log('[server] ⚠ Intentionally vulnerable. Keep it on localhost. Never deploy it publicly.');
});

function shutdown(signal: string): void {
  console.log(`[server] ${signal} received, shutting down`);
  server.close(() => {
    closePool().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
