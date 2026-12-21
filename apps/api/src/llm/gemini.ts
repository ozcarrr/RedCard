// Gemini adapter (Google AI Studio) via the official @google/genai SDK.
import {
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type GenerateContentParameters,
  type Part,
} from '@google/genai';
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

/** The part of the SDK client we use; tests inject a fake (no network). */
export interface GeminiClientLike {
  models: {
    generateContent(params: GenerateContentParameters): Promise<{
      candidates?: Array<{ content?: Content; finishReason?: string }>;
      promptFeedback?: { blockReason?: string };
    }>;
  };
}

export interface GeminiOptions {
  apiKey: string;
  model: string;
  client?: GeminiClientLike;
}

function isGeminiContent(v: unknown): v is Content {
  return typeof v === 'object' && v !== null && Array.isArray((v as Content).parts);
}

function parseToolContent(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return content;
  }
}

/** Neutral messages → Gemini `contents`. Consecutive tool results become one user turn. */
export function toGeminiContents(messages: LlmMessage[]): Content[] {
  const out: Content[] = [];
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', parts: [{ text: m.content }] });
    } else if (m.role === 'assistant') {
      if (isGeminiContent(m.providerData)) {
        out.push(m.providerData); // keeps thoughtSignature parts intact
        continue;
      }
      const parts: Part[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const c of m.toolCalls ?? []) {
        parts.push({ functionCall: { name: c.name, args: c.args, ...(c.id ? { id: c.id } : {}) } });
      }
      if (parts.length) out.push({ role: 'model', parts });
    } else {
      const result = parseToolContent(m.content);
      const response =
        result && typeof result === 'object' && !Array.isArray(result) && 'error' in result
          ? { error: (result as { error: unknown }).error }
          : { output: result };
      const part: Part = { functionResponse: { name: m.name, response, ...(m.toolCallId ? { id: m.toolCallId } : {}) } };
      const prev = out[out.length - 1];
      if (prev && prev.role === 'user' && prev.parts?.every((p) => p.functionResponse)) {
        prev.parts.push(part);
      } else {
        out.push({ role: 'user', parts: [part] });
      }
    }
  }
  return out;
}

export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini' as const;
  readonly model: string;
  readonly #apiKey: string;
  readonly #client: GeminiClientLike;

  constructor(opts: GeminiOptions) {
    this.model = opts.model;
    this.#apiKey = opts.apiKey;
    this.#client =
      opts.client ??
      new GoogleGenAI({
        apiKey: opts.apiKey,
        httpOptions: {
          timeout: REQUEST_TIMEOUT_MS,
          // One short retry for transient errors. Free-tier quota errors (429)
          // usually last a minute, so we don't hammer the API: the user gets
          // LLM_RATE_LIMITED and retries by hand.
          retryOptions: { attempts: 2, initialDelay: 2, maxDelay: 4, httpStatusCodes: [500, 503] },
        },
      });
  }

  async chat(req: LlmChatRequest): Promise<LlmChatResponse> {
    const system = req.locale ? `${req.system}\n\nAlways answer in ${localeName(req.locale)}.` : req.system;
    const params: GenerateContentParameters = {
      model: this.model,
      contents: toGeminiContents(req.messages),
      config: {
        systemInstruction: system,
        temperature: TEMPERATURE,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        automaticFunctionCalling: { disable: true },
        ...(req.tools?.length
          ? {
              tools: [
                {
                  functionDeclarations: req.tools.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parametersJsonSchema: t.parameters,
                  })),
                },
              ],
            }
          : {}),
      },
    };

    let response: Awaited<ReturnType<GeminiClientLike['models']['generateContent']>>;
    try {
      response = await this.#client.models.generateContent(params);
    } catch (err) {
      throw this.#mapError(err);
    }

    const content = response.candidates?.[0]?.content;
    const parts = content?.parts ?? [];
    const text = parts
      .filter((p) => typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('')
      .trim();
    const toolCalls: LlmToolCall[] = parts
      .map((p) => p.functionCall)
      .filter((fc): fc is FunctionCall => !!fc && typeof fc.name === 'string')
      .map((fc) => ({ ...(fc.id ? { id: fc.id } : {}), name: fc.name!, args: fc.args ?? {} }));

    return {
      ...(text ? { text } : {}),
      ...(toolCalls.length ? { toolCalls } : {}),
      ...(content ? { providerData: { role: 'model', parts } satisfies Content } : {}),
    };
  }

  #mapError(err: unknown): Error {
    const e = err as { status?: unknown; code?: unknown; message?: unknown; name?: unknown };
    const status = typeof e?.status === 'number' ? e.status : typeof e?.code === 'number' ? e.code : undefined;
    const message = typeof e?.message === 'string' ? e.message : String(err);
    const isQuota = /RESOURCE_EXHAUSTED|quota/i.test(message);
    console.error(`[llm:gemini] request failed (status ${status ?? 'n/a'}): ${redact(message, [this.#apiKey]).slice(0, 500)}`);
    if (status === undefined && !isQuota) {
      const timedOut = /abort|timeout/i.test(message) || e?.name === 'AbortError';
      return llmProviderError(timedOut ? 'the request timed out.' : 'could not reach the Gemini API.');
    }
    return mapProviderStatus(status, isQuota);
  }
}
