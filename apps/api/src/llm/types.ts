// Provider-neutral LLM types (docs/architecture.md §7).
//
// A conversation is a list of LlmMessage. A tool loop (see agent.ts) calls
// `provider.chat()`, executes any tool calls the model asks for, appends the
// results as `tool` messages and calls the model again.
import type { ResolvedLlmProvider } from '../config.ts';

export type Locale = 'en' | 'es';

/** JSON Schema (subset) describing a tool's arguments. Always an object schema. */
export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, { type: 'string' | 'integer' | 'number' | 'boolean'; description?: string; enum?: string[] }>;
  required?: string[];
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchemaObject;
}

export interface LlmToolCall {
  /** Provider-assigned id, echoed back with the result (OpenAI-style APIs need it). */
  id?: string;
  name: string;
  args: Record<string, unknown>;
}

export type LlmMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content?: string;
      toolCalls?: LlmToolCall[];
      /**
       * The provider's raw message, replayed verbatim on the next call. Gemini 3
       * needs this: function-call parts carry a `thoughtSignature` that must be
       * sent back unchanged or the follow-up request fails.
       */
      providerData?: unknown;
    }
  | { role: 'tool'; toolCallId?: string; name: string; /** JSON-encoded result */ content: string };

export interface LlmChatRequest {
  system: string;
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  /** Language the answer should be in. Real models get it via the system prompt; the mock uses it for its templates. */
  locale?: Locale;
}

export interface LlmChatResponse {
  text?: string;
  toolCalls?: LlmToolCall[];
  providerData?: unknown;
}

export interface LlmProvider {
  readonly name: ResolvedLlmProvider;
  readonly model: string;
  chat(request: LlmChatRequest): Promise<LlmChatResponse>;
}

// ---- Hard limits (per request, per process) ------------------------------
// Keep free-tier quotas safe: one user request never costs more than
// MAX_TOOL_ITERATIONS model calls, and every call is capped in output tokens.

/** Maximum model calls in one tool loop (one HTTP request to our API). */
export const MAX_TOOL_ITERATIONS = 4;
/** Maximum tool calls executed from a single model response. */
export const MAX_TOOL_CALLS_PER_STEP = 5;
/** maxOutputTokens / max_tokens sent to real providers. Includes Gemini "thinking" tokens. */
export const MAX_OUTPUT_TOKENS = 2048;
/** Low temperature: we want agents that follow instructions, not creative writing. */
export const TEMPERATURE = 0.2;
/** Per-call timeout for real providers, in ms. */
export const REQUEST_TIMEOUT_MS = 60_000;

/** Deterministic JSON (sorted keys), used to compare tool-call arguments. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function localeName(locale: Locale | undefined): string {
  return locale === 'es' ? 'Spanish (español)' : 'English';
}
