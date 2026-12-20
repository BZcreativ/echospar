import { TurnEvalSchema, type EvaluateTurnRequest, type LLMProvider, type StreamTurnRequest, type TurnEval } from '@echospar/shared';
import { SHADOW_EVALUATOR_SYSTEM_PROMPT } from '../prompts';

export class OpenAILLMProvider implements LLMProvider {
  readonly name = 'openai';

  constructor(
    private readonly apiKey: string,
    private readonly llmModel: string,
    private readonly evalModel: string,
  ) {}

  async *streamTurn(req: StreamTurnRequest): AsyncIterable<string> {
    if (!this.apiKey) {
      throw new Error('OPENAI_API_KEY is required when LLM_PROVIDER=openai');
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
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
      throw new Error(`OpenAI stream failed: HTTP ${res.status}`);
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
        try {
          const parsed = JSON.parse(data) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const token = parsed.choices?.[0]?.delta?.content;
          if (token) yield token;
        } catch {
          // Ignore incomplete keep-alive chunk
        }
      }
    }
  }

  async evaluate(req: EvaluateTurnRequest): Promise<TurnEval> {
    if (!this.apiKey) {
      throw new Error('OPENAI_API_KEY is required when LLM_PROVIDER=openai');
    }

    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: this.evalModel,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SHADOW_EVALUATOR_SYSTEM_PROMPT },
          {
            role: 'user',
            content: JSON.stringify({
              persona: req.persona,
              turn_index: req.turnIndex,
              prior_weaknesses: req.priorWeaknesses,
              latest_caller_turn: req.lastCallerTurn,
              recent_transcript: req.transcript.slice(-6),
            }),
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`OpenAI evaluate failed: HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('OpenAI evaluate returned empty content');
    }
    return TurnEvalSchema.parse(JSON.parse(content));
  }
}
