import { type EvaluateTurnRequest, type LLMProvider, type StreamTurnRequest, type TurnEval } from '@echospar/shared';
import { SHADOW_EVALUATOR_SYSTEM_PROMPT } from '../prompts';
import { TURN_EVAL_JSON_SCHEMA, parseTurnEval } from '../turnEval';
import { EVALUATE_TIMEOUT_MS } from './timeouts';

export class OpenAILLMProvider implements LLMProvider {
  /** OpenRouter speaks the same API, so it reuses this adapter with its own name and URL. */
  constructor(
    private readonly apiKey: string,
    private readonly llmModel: string,
    private readonly evalModel: string,
    readonly name: 'openai' | 'openrouter' = 'openai',
    private readonly baseUrl = 'https://api.openai.com/v1',
  ) {}

  async *streamTurn(req: StreamTurnRequest): AsyncIterable<string> {
    if (!this.apiKey) {
      throw new Error(`${this.name.toUpperCase()}_API_KEY is required when LLM_PROVIDER=${this.name}`);
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.llmModel,
        stream: true,
        temperature: 0.7,
        max_tokens: 140,
        messages: [
          { role: 'system', content: req.systemPrompt },
          ...req.history.map((t) => ({ role: t.role, content: t.content })),
        ],
      }),
      signal: req.signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`${this.name} stream failed: HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      if (req.signal.aborted) {
        await reader.cancel();
        return;
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (data === '[DONE]') return;
        let parsed: { choices?: Array<{ delta?: { content?: string } }>; error?: { code?: string | number } };
        try {
          parsed = JSON.parse(data);
        } catch {
          // Ignore incomplete keep-alive chunk
          continue;
        }
        // OpenRouter reports a failure after the first token inside the stream, with HTTP 200
        if (parsed.error) throw new Error(`${this.name} stream failed: ${parsed.error.code ?? 'unknown error'}`);
        const token = parsed.choices?.[0]?.delta?.content;
        if (token) yield token;
      }
    }
  }

  async evaluate(req: EvaluateTurnRequest): Promise<TurnEval> {
    if (!this.apiKey) {
      throw new Error(`${this.name.toUpperCase()}_API_KEY is required when LLM_PROVIDER=${this.name}`);
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.evalModel,
        temperature: 0.1,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'turn_eval', strict: true, schema: TURN_EVAL_JSON_SCHEMA },
        },
        messages: [
          { role: 'system', content: SHADOW_EVALUATOR_SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              persona: req.persona,
              turn_index: req.turnIndex,
              prior_weaknesses: req.priorWeaknesses,
              latest_caller_turn: req.lastCallerTurn,
              recent_transcript: req.transcript.slice(-12),
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(EVALUATE_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new Error(`${this.name} evaluate failed: HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error(`${this.name} evaluate returned empty content`);
    }
    return parseTurnEval(content);
  }
}
