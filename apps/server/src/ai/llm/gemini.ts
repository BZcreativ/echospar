import { type EvaluateTurnRequest, type LLMProvider, type StreamTurnRequest, type TurnEval } from '@echospar/shared';
import { SHADOW_EVALUATOR_SYSTEM_PROMPT } from '../prompts';
import { TURN_EVAL_JSON_SCHEMA, parseTurnEval } from '../turnEval';
import { EVALUATE_TIMEOUT_MS } from './timeouts';

export class GeminiLLMProvider implements LLMProvider {
  readonly name = 'gemini';

  constructor(
    private readonly apiKey: string,
    private readonly llmModel: string,
    private readonly evalModel: string,
  ) {}

  async *streamTurn(req: StreamTurnRequest): AsyncIterable<string> {
    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER=gemini');
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.llmModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.systemPrompt }] },
        contents: req.history.map((t) => ({
          role: t.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: t.content }],
        })),
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 160,
        },
      }),
      signal: req.signal,
    });

    if (!res.ok || !res.body) {
      throw new Error(`Gemini stream failed: HTTP ${res.status}`);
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
        if (!data) continue;
        try {
          const parsed = JSON.parse(data) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          const token = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
          if (token) yield token;
        } catch {
          // Ignore malformed keep-alive chunk
        }
      }
    }
  }

  async evaluate(req: EvaluateTurnRequest): Promise<TurnEval> {
    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER=gemini');
    }

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.evalModel)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SHADOW_EVALUATOR_SYSTEM_PROMPT }] },
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: JSON.stringify({
                  persona: req.persona,
                  turn_index: req.turnIndex,
                  prior_weaknesses: req.priorWeaknesses,
                  latest_caller_turn: req.lastCallerTurn,
                  recent_transcript: req.transcript.slice(-12),
                }),
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseJsonSchema: TURN_EVAL_JSON_SCHEMA,
        },
      }),
      signal: AbortSignal.timeout(EVALUATE_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new Error(`Gemini evaluate failed: HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) {
      throw new Error('Gemini evaluate returned empty content');
    }
    return parseTurnEval(content);
  }
}
