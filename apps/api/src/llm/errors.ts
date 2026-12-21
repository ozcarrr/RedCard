// LLM errors as HttpErrors, so routes can just let them bubble to the error handler.
import { HttpError } from '../http/errors.ts';

export function llmDisabledError(): HttpError {
  return new HttpError(
    503,
    'LLM_DISABLED',
    'AI features are disabled: configure an LLM provider (e.g. GEMINI_API_KEY) to enable them.',
  );
}

export function llmRateLimitedError(): HttpError {
  return new HttpError(
    429,
    'LLM_RATE_LIMITED',
    'The AI provider is rate-limiting this app (free-tier quota). Wait a minute and try again.',
  );
}

/** Generic provider failure. Never includes the provider's raw message (it could echo the key or prompt). */
export function llmProviderError(detail: string): HttpError {
  return new HttpError(502, 'LLM_ERROR', `The AI provider returned an error: ${detail}`);
}

/** Removes secrets from a string before logging it. */
export function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('***');
  }
  // API keys in URLs (…?key=AIza…) even if the configured key differs.
  return out.replace(/([?&]key=)[^&\s"']+/gi, '$1***').replace(/AIza[0-9A-Za-z_-]{20,}/g, 'AIza***');
}

/** Maps an HTTP status from a provider to our error. */
export function mapProviderStatus(status: number | undefined, isQuota = false): HttpError {
  if (status === 429 || isQuota) return llmRateLimitedError();
  if (status === 400) return llmProviderError('the request was rejected (check the model name).');
  if (status === 401 || status === 403) return llmProviderError('the API key was rejected (check your LLM settings).');
  if (status === 404) return llmProviderError('model not found (check GEMINI_MODEL / OPENAI_COMPAT_MODEL).');
  if (status !== undefined && status >= 500) return llmProviderError('the service is temporarily unavailable. Try again.');
  return llmProviderError(status ? `HTTP ${status}.` : 'the request failed.');
}
