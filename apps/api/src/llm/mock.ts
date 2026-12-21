// TEST FIXTURE — deterministic stand-in for a real model. No network, no randomness.
//
// Used by the test suite (and by LLM_PROVIDER=mock for offline demos) so the AI
// scout's plumbing — tool loop, persistence, routes, locale — can be exercised
// without an API key. It is NOT a model and does not "understand" anything:
//
//   1. If the *user's own latest message* contains a player id like `#123` and a
//      `get_player` tool is offered, the first call returns one `get_player`
//      tool call for that id.
//   2. Once that tool's result is in the conversation, it summarises the
//      result's name / position / overall with a fixed template.
//   3. Otherwise it returns a fixed templated greeting.
//
// It only ever derives tool calls from the user's message. Tool-result content
// is read for the three display fields above and nothing else: it never decides
// what to do next based on tool output.
import type { LlmChatRequest, LlmChatResponse, LlmMessage, LlmProvider, Locale } from './types.ts';

const PLAYER_ID_RE = /#(\d{1,9})\b/;

const TEMPLATES = {
  en: {
    greeting:
      "I'm your RedCard scout (offline mock). Mention a player id like #123 and I'll look them up for you.",
    summary: (name: string, position: string, overall: string) =>
      `Scout report: ${name} plays as ${position} with an overall rating of ${overall}.`,
    notFound: (id: string) => `I couldn't find a player with id #${id}.`,
  },
  es: {
    greeting:
      'Soy tu ojeador de RedCard (modo simulado sin conexión). Menciona un id de jugador como #123 y lo buscaré.',
    summary: (name: string, position: string, overall: string) =>
      `Informe del ojeador: ${name} juega de ${position} con una valoración general de ${overall}.`,
    notFound: (id: string) => `No encontré ningún jugador con el id #${id}.`,
  },
} as const;

function lastUserIndex(messages: LlmMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === 'user') return i;
  return -1;
}

function field(obj: unknown, ...path: string[]): string | undefined {
  let cur: unknown = obj;
  for (const k of path) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return typeof cur === 'string' || typeof cur === 'number' ? String(cur) : undefined;
}

export class MockProvider implements LlmProvider {
  readonly name = 'mock' as const;
  readonly model = 'mock';

  async chat(req: LlmChatRequest): Promise<LlmChatResponse> {
    const t = TEMPLATES[(req.locale ?? 'en') satisfies Locale];
    const idx = lastUserIndex(req.messages);
    const userText = idx >= 0 ? (req.messages[idx] as { content: string }).content : '';
    const playerId = PLAYER_ID_RE.exec(userText)?.[1];
    const offersGetPlayer = req.tools?.some((tool) => tool.name === 'get_player') ?? false;

    if (!playerId || !offersGetPlayer) return { text: t.greeting };

    // Has the get_player call for this turn already been answered?
    const result = req.messages
      .slice(idx + 1)
      .find((m): m is Extract<LlmMessage, { role: 'tool' }> => m.role === 'tool' && m.name === 'get_player');

    if (!result) {
      return {
        toolCalls: [{ id: 'mock_call_1', name: 'get_player', args: { player_id: Number(playerId) } }],
      };
    }

    let data: unknown;
    try {
      data = JSON.parse(result.content);
    } catch {
      data = undefined;
    }
    const name = field(data, 'display_name');
    const position = field(data, 'position');
    const overall = field(data, 'overall');
    if (!name || !position || !overall) return { text: t.notFound(playerId) };
    return { text: t.summary(name, position, overall) };
  }
}
