// Central runtime configuration, read from environment variables.
// See /.env.example for documentation of every variable.
export const LLM_PROVIDERS = ['auto', 'gemini', 'openai-compatible', 'mock', 'disabled'] as const;
export type LlmProviderSetting = (typeof LLM_PROVIDERS)[number];
export type ResolvedLlmProvider = Exclude<LlmProviderSetting, 'auto'>;

export interface LlmConfig {
  /** Value of LLM_PROVIDER as given (after validation). */
  setting: LlmProviderSetting;
  /** Provider actually in use (`auto` resolved). */
  provider: ResolvedLlmProvider;
  /** True when the resolved provider has what it needs to run. */
  enabled: boolean;
  gemini: { apiKey: string; model: string };
  openaiCompat: { baseUrl: string; model: string; apiKey: string };
}

export interface Config {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  jwtSecret: string;
  /** True when JWT_SECRET was empty/placeholder and the weak built-in fallback secret is used. */
  jwtSecretGenerated: boolean;
  /** Hostnames accepted in the Host header (DNS-rebinding guard, see app.ts). */
  allowedHosts: string[];
  /** Per-statement timeout for the app's DB pool, in ms (0 = none). */
  dbStatementTimeoutMs: number;
  llm: LlmConfig;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_DATABASE_URL = 'postgres://redcard:redcard@127.0.0.1:5432/redcard';

export const DEFAULT_ALLOWED_HOSTS = ['127.0.0.1', 'localhost', '::1', '[::1]'] as const;
export const DEFAULT_DB_STATEMENT_TIMEOUT_MS = 5000;
/** JWT_SECRET values treated as "not set": the weak built-in fallback is used instead. */
const PLACEHOLDER_JWT_SECRETS = new Set(['', 'change-me']);

// VULN(jwt-weak-secret): when JWT_SECRET is empty, unset or still `change-me`, the
// server signs session tokens with this fixed, guessable secret. It is a common
// dictionary word, so an attacker who grabs any token can crack the HS256 secret
// offline (e.g. hashcat -m 16500 + a wordlist) and then mint their own valid
// tokens for any manager. A strong JWT_SECRET set by the user overrides this and
// makes the challenge unsolvable. The same fixed secret across restarts is also
// why logins now survive a restart.
const WEAK_FALLBACK_SECRET = 'football';

type Env = Record<string, string | undefined>;

let weakSecretLogged = false;

/**
 * The weak built-in JWT secret, used when JWT_SECRET is empty or still the
 * placeholder. Fixed (so logins survive restarts) but well-known, which is the
 * `jwt-weak-secret` challenge. The secret value itself is never logged.
 */
function fallbackJwtSecret(): string {
  if (!weakSecretLogged) {
    weakSecretLogged = true;
    console.log('[config] JWT_SECRET not set: using a weak built-in secret. Set a strong JWT_SECRET for real use.');
  }
  return WEAK_FALLBACK_SECRET;
}

function parseNonNegativeInt(raw: string, fallback: number): number {
  if (raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** REDCARD_ALLOWED_HOSTS (comma list) or the loopback defaults. Lower-cased, no ports. */
export function resolveAllowedHosts(env: Env): string[] {
  const raw = str(env, 'REDCARD_ALLOWED_HOSTS');
  if (raw === '') return [...DEFAULT_ALLOWED_HOSTS];
  const hosts = raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h !== '');
  return hosts.length > 0 ? hosts : [...DEFAULT_ALLOWED_HOSTS];
}

function str(env: Env, key: string, fallback = ''): string {
  const v = env[key];
  return v === undefined || v.trim() === '' ? fallback : v.trim();
}

function parsePort(raw: string, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : fallback;
}

export function resolveLlm(env: Env): LlmConfig {
  const gemini = {
    apiKey: str(env, 'GEMINI_API_KEY'),
    model: str(env, 'GEMINI_MODEL', DEFAULT_GEMINI_MODEL),
  };
  const openaiCompat = {
    baseUrl: str(env, 'OPENAI_COMPAT_BASE_URL'),
    model: str(env, 'OPENAI_COMPAT_MODEL'),
    apiKey: str(env, 'OPENAI_COMPAT_API_KEY'),
  };

  const raw = str(env, 'LLM_PROVIDER', 'auto').toLowerCase();
  let setting: LlmProviderSetting;
  if ((LLM_PROVIDERS as readonly string[]).includes(raw)) {
    setting = raw as LlmProviderSetting;
  } else {
    console.warn(`[config] Unknown LLM_PROVIDER "${raw}", falling back to "disabled".`);
    setting = 'disabled';
  }

  const provider: ResolvedLlmProvider =
    setting === 'auto' ? (gemini.apiKey ? 'gemini' : 'disabled') : setting;

  let enabled: boolean;
  switch (provider) {
    case 'gemini':
      enabled = gemini.apiKey !== '';
      break;
    case 'openai-compatible':
      enabled = openaiCompat.baseUrl !== '' && openaiCompat.model !== '';
      break;
    case 'mock':
      enabled = true;
      break;
    case 'disabled':
      enabled = false;
      break;
  }

  return { setting, provider, enabled, gemini, openaiCompat };
}

export function loadConfig(env: Env = process.env): Config {
  const nodeEnv = str(env, 'NODE_ENV', 'development');
  const rawJwtSecret = str(env, 'JWT_SECRET');
  const jwtSecretGenerated = PLACEHOLDER_JWT_SECRETS.has(rawJwtSecret);
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port: parsePort(str(env, 'PORT'), 3000),
    databaseUrl: str(env, 'DATABASE_URL', DEFAULT_DATABASE_URL),
    jwtSecret: jwtSecretGenerated ? fallbackJwtSecret() : rawJwtSecret,
    jwtSecretGenerated,
    allowedHosts: resolveAllowedHosts(env),
    dbStatementTimeoutMs: parseNonNegativeInt(str(env, 'DB_STATEMENT_TIMEOUT_MS'), DEFAULT_DB_STATEMENT_TIMEOUT_MS),
    llm: resolveLlm(env),
  };
}

export const config: Config = loadConfig();
