// Used when no LLM is configured. Every call fails with 503 LLM_DISABLED.
import { llmDisabledError } from './errors.ts';
import type { LlmChatResponse, LlmProvider } from './types.ts';

export class DisabledProvider implements LlmProvider {
  readonly name = 'disabled' as const;
  readonly model = '';

  async chat(): Promise<LlmChatResponse> {
    throw llmDisabledError();
  }
}
