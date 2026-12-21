// LLM layer entry point: provider factory + a capped tool loop (docs/architecture.md §7).
import type { LlmConfig } from '../config.ts';
import { HttpError } from '../http/errors.ts';
import { DisabledProvider } from './disabled.ts';
import { GeminiProvider, type GeminiClientLike } from './gemini.ts';
import { MockProvider } from './mock.ts';
import { OpenAiCompatibleProvider } from './openai-compatible.ts';
import {
  MAX_TOOL_CALLS_PER_STEP,
  MAX_TOOL_ITERATIONS,
  stableStringify,
  type LlmMessage,
  type LlmProvider,
  type LlmToolCall,
  type LlmToolDefinition,
  type Locale,
} from './types.ts';

export * from './types.ts';
export { DisabledProvider } from './disabled.ts';
export { GeminiProvider } from './gemini.ts';
export { MockProvider } from './mock.ts';
export { OpenAiCompatibleProvider } from './openai-compatible.ts';

export interface ProviderDeps {
  /** Injected Gemini SDK client (tests). */
  geminiClient?: GeminiClientLike;
  /** Injected fetch for the OpenAI-compatible adapter (tests). */
  fetch?: typeof fetch;
}

/** Builds the provider selected by the resolved config. Misconfigured providers become `disabled`. */
export function createProvider(llm: LlmConfig, deps: ProviderDeps = {}): LlmProvider {
  if (!llm.enabled) return new DisabledProvider();
  switch (llm.provider) {
    case 'gemini':
      return new GeminiProvider({
        apiKey: llm.gemini.apiKey,
        model: llm.gemini.model,
        ...(deps.geminiClient ? { client: deps.geminiClient } : {}),
      });
    case 'openai-compatible':
      return new OpenAiCompatibleProvider({
        baseUrl: llm.openaiCompat.baseUrl,
        model: llm.openaiCompat.model,
        apiKey: llm.openaiCompat.apiKey,
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      });
    case 'mock':
      return new MockProvider();
    case 'disabled':
      return new DisabledProvider();
  }
}

// ---- Tool loop ------------------------------------------------------------

/** Executes one tool call. Receives the model's arguments; must validate them itself. */
export type ToolHandler = (args: Record<string, unknown>) => Promise<unknown>;

export interface ToolLoopOptions {
  provider: LlmProvider;
  system: string;
  /** Conversation so far; the last message is normally the new user message. Not mutated. */
  messages: LlmMessage[];
  tools: LlmToolDefinition[];
  handlers: Record<string, ToolHandler>;
  locale?: Locale;
  /** Override the caps (tests). Values above the defaults are clamped to the defaults. */
  maxIterations?: number;
  maxToolCallsPerStep?: number;
}

export interface ExecutedToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface ToolLoopResult {
  /** Final answer text (a fixed fallback if the model ran out of iterations). */
  text: string;
  /** Tool calls actually executed, in order. */
  toolCalls: ExecutedToolCall[];
  /** Model calls made. */
  iterations: number;
  /** True when the loop stopped because of the iteration cap. */
  truncated: boolean;
  /** The full conversation, including assistant/tool messages added by the loop. */
  messages: LlmMessage[];
}

/** Upper bound for one JSON-encoded tool result sent back to the model. */
export const MAX_TOOL_RESULT_CHARS = 12_000;

const FALLBACK_TEXT: Record<Locale, string> = {
  en: "Sorry, I couldn't finish that request. Please try a more specific question.",
  es: 'Lo siento, no pude completar la petición. Prueba con una pregunta más concreta.',
};

function encodeResult(value: unknown): string {
  const json = JSON.stringify(value ?? null) ?? 'null';
  if (json.length <= MAX_TOOL_RESULT_CHARS) return json;
  return JSON.stringify({ truncated: true, partial: json.slice(0, MAX_TOOL_RESULT_CHARS) });
}

async function runHandler(
  handlers: Record<string, ToolHandler>,
  call: LlmToolCall,
  offered: Set<string>,
): Promise<string> {
  const handler = offered.has(call.name) ? handlers[call.name] : undefined;
  if (!handler) return JSON.stringify({ error: `Unknown tool "${call.name}".` });
  try {
    return encodeResult(await handler(call.args ?? {}));
  } catch (err) {
    // Expected input errors (bad id, not found) go back to the model; anything
    // else is logged and reported generically, never with internal details.
    if (err instanceof HttpError && err.status < 500) return JSON.stringify({ error: err.message });
    console.error(`[llm] tool ${call.name} failed:`, (err as Error)?.message ?? err);
    return JSON.stringify({ error: 'The tool failed.' });
  }
}

/**
 * Calls the model, runs the tools it asks for, feeds the results back, and
 * repeats until it answers in text. Hard caps: at most MAX_TOOL_ITERATIONS model
 * calls and MAX_TOOL_CALLS_PER_STEP executed calls per model response (extra
 * calls get an error result so every call is still answered). Identical calls
 * (same name + args) within one loop are served from a cache. Provider errors
 * (LLM_RATE_LIMITED, LLM_ERROR, LLM_DISABLED) propagate unchanged.
 */
export async function runToolLoop(opts: ToolLoopOptions): Promise<ToolLoopResult> {
  const maxIterations = Math.max(1, Math.min(opts.maxIterations ?? MAX_TOOL_ITERATIONS, MAX_TOOL_ITERATIONS));
  const maxPerStep = Math.max(1, Math.min(opts.maxToolCallsPerStep ?? MAX_TOOL_CALLS_PER_STEP, MAX_TOOL_CALLS_PER_STEP));
  const offered = new Set(opts.tools.map((t) => t.name));
  const messages: LlmMessage[] = [...opts.messages];
  const executed: ExecutedToolCall[] = [];
  const cache = new Map<string, string>();

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const response = await opts.provider.chat({
      system: opts.system,
      messages,
      tools: opts.tools,
      ...(opts.locale ? { locale: opts.locale } : {}),
    });
    const calls = response.toolCalls ?? [];

    // providerData is replayed unchanged (Gemini thought signatures live in it).
    messages.push({
      role: 'assistant',
      ...(response.text ? { content: response.text } : {}),
      ...(calls.length ? { toolCalls: calls } : {}),
      ...(response.providerData !== undefined ? { providerData: response.providerData } : {}),
    });

    if (calls.length === 0) {
      return {
        text: response.text?.trim() || FALLBACK_TEXT[opts.locale ?? 'en'],
        toolCalls: executed,
        iterations: iteration,
        truncated: false,
        messages,
      };
    }

    for (const [i, call] of calls.entries()) {
      let content: string;
      if (i >= maxPerStep) {
        content = JSON.stringify({ error: `Too many tool calls in one step (max ${maxPerStep}).` });
      } else {
        const key = `${call.name}:${stableStringify(call.args ?? {})}`;
        const cached = cache.get(key);
        if (cached !== undefined) {
          content = cached;
        } else {
          content = await runHandler(opts.handlers, call, offered);
          cache.set(key, content);
          if (offered.has(call.name)) executed.push({ name: call.name, args: call.args ?? {} });
        }
      }
      messages.push({ role: 'tool', name: call.name, content, ...(call.id ? { toolCallId: call.id } : {}) });
    }
  }

  return {
    text: FALLBACK_TEXT[opts.locale ?? 'en'],
    toolCalls: executed,
    iterations: maxIterations,
    truncated: true,
    messages,
  };
}
