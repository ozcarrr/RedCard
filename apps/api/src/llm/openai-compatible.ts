// OpenAI-compatible Chat Completions adapter (Ollama, LM Studio, vLLM, or
// Gemini's beta endpoint https://generativelanguage.googleapis.com/v1beta/openai/).
// Plain fetch, no SDK.
import { llmProviderError, mapProviderStatus, redact } from './errors.ts';
import {
  MAX_OUTPUT_TOKENS,
  REQUEST_TIMEOUT_MS,
  TEMPERATURE,
  localeName,
  type LlmChatRequest,
  type LlmChatResponse,
  type LlmMessage,
  type LlmProvider,
  type LlmToolCall,
} from './types.ts';

export interface OpenAiCompatOptions {
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetch?: typeof fetch;
}

interface OaiToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string | Record<string, unknown> };
}

interface OaiMessage {
  role: string;
  content?: string | null;
  tool_calls?: OaiToolCall[];
  tool_call_id?: string;
  name?: string;
  [k: string]: unknown;
}

function isOaiAssistant(v: unknown): v is OaiMessage {
  return typeof v === 'object' && v !== null && (v as OaiMessage).role === 'assistant';
}

export function toOpenAiMessages(system: string, messages: LlmMessage[]): OaiMessage[] {
  const out: OaiMessage[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.role === 'assistant') {
      if (isOaiAssistant(m.providerData)) {
        out.push(m.providerData); // replay as received (Gemini-compat keeps thought signatures in it)
        continue;
      }
      out.push({
        role: 'assistant',
        content: m.content ?? null,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((c, i) => ({
                id: c.id ?? `call_${i}`,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.args) },
              })),
            }
          : {}),
      });
    } else {
      out.push({ role: 'tool', tool_call_id: m.toolCallId ?? '', name: m.name, content: m.content });
    }
  }
  return out;
}

function parseArgs(raw: string | Record<string, unknown> | undefined): Record<string, unknown> {
  if (raw && typeof raw === 'object') return raw;
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name = 'openai-compatible' as const;
  readonly model: string;
  readonly #url: string;
  readonly #apiKey: string;
  readonly #fetch: typeof fetch;

  constructor(opts: OpenAiCompatOptions) {
    this.model = opts.model;
    this.#url = `${opts.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    this.#apiKey = opts.apiKey ?? '';
    this.#fetch = opts.fetch ?? fetch;
  }

  async chat(req: LlmChatRequest): Promise<LlmChatResponse> {
    const system = req.locale ? `${req.system}\n\nAlways answer in ${localeName(req.locale)}.` : req.system;
    const body = {
      model: this.model,
      messages: toOpenAiMessages(system, req.messages),
      temperature: TEMPERATURE,
      max_tokens: MAX_OUTPUT_TOKENS,
      stream: false,
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              type: 'function',
              function: { name: t.name, description: t.description, parameters: t.parameters },
            })),
          }
        : {}),
    };

    let res: Response;
    try {
      res = await this.#fetch(this.#url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.#apiKey ? { authorization: `Bearer ${this.#apiKey}` } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const msg = redact((err as Error)?.message ?? String(err), [this.#apiKey]);
      console.error(`[llm:openai-compatible] request failed: ${msg.slice(0, 300)}`);
      throw llmProviderError(/abort|timeout/i.test(msg) ? 'the request timed out.' : 'could not reach the LLM server.');
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      console.error(
        `[llm:openai-compatible] HTTP ${res.status}: ${redact(text, [this.#apiKey]).slice(0, 500)}`,
      );
      throw mapProviderStatus(res.status, /RESOURCE_EXHAUSTED/.test(text));
    }

    let data: { choices?: Array<{ message?: OaiMessage }> };
    try {
      data = (await res.json()) as typeof data;
    } catch {
      throw llmProviderError('the response was not valid JSON.');
    }
    const message = data.choices?.[0]?.message;
    if (!message) return {};
    const toolCalls: LlmToolCall[] = (message.tool_calls ?? [])
      .filter((c) => typeof c.function?.name === 'string')
      .map((c, i) => ({ id: c.id ?? `call_${i}`, name: c.function!.name!, args: parseArgs(c.function!.arguments) }));
    // Some servers omit tool call ids; make the replayed message consistent with our ids.
    const providerData: OaiMessage = {
      ...message,
      role: 'assistant',
      ...(message.tool_calls?.length
        ? { tool_calls: message.tool_calls.map((c, i) => ({ ...c, id: c.id ?? `call_${i}` })) }
        : {}),
    };
    const text = typeof message.content === 'string' ? message.content.trim() : '';
    return {
      ...(text ? { text } : {}),
      ...(toolCalls.length ? { toolCalls } : {}),
      providerData,
    };
  }
}
