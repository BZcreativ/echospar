import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StreamTurnRequest } from '@echospar/shared';
import { createLLMProvider } from '../src/ai/llm/index';
import { loadServerConfig } from '../src/config';

const turn: StreamTurnRequest = {
  persona: 'curie',
  systemPrompt: 'Be brief.',
  history: [{ role: 'user', content: 'Hello', status: 'completed' }],
  maxSentences: 2,
  signal: new AbortController().signal,
};

function openRouter(model: string, ...events: string[]) {
  vi.stubEnv('LLM_PROVIDER', 'openrouter');
  vi.stubEnv('SAFE_MODE', '0');
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  vi.stubEnv('LLM_MODEL', model);
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(events.join('\n\n') + '\n\n'));
  vi.stubGlobal('fetch', fetchMock);
  return { llm: createLLMProvider(loadServerConfig()), fetchMock };
}

async function read(stream: AsyncIterable<string>): Promise<string> {
  let text = '';
  for await (const token of stream) text += token;
  return text;
}

describe('OpenRouter as a backup for Gemini', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['gemini-3.5-flash-lite', 'google/gemini-3.5-flash-lite'],
    ['openai/gpt-4o-mini', 'openai/gpt-4o-mini'],
  ])('streams a reply with LLM_MODEL=%s', async (configured, requested) => {
    const { llm, fetchMock } = openRouter(
      configured,
      ': OPENROUTER PROCESSING',
      'data: {"choices":[{"delta":{"content":"Prove "}}]}',
      'data: {"choices":[{"delta":{"content":"it."}}]}',
      'data: [DONE]',
    );
    expect(await read(llm.streamTurn(turn))).toBe('Prove it.');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer test-key' });
    expect(JSON.parse(init.body as string).model).toBe(requested);
  });

  it('fails when OpenRouter reports an error in the middle of a reply', async () => {
    const { llm } = openRouter(
      'gemini-3.5-flash-lite',
      'data: {"choices":[{"delta":{"content":"Prove "}}]}',
      'data: {"error":{"code":502,"message":"Provider disconnected"},"choices":[{"delta":{"content":""},"finish_reason":"error"}]}',
    );
    await expect(read(llm.streamTurn(turn))).rejects.toThrow('openrouter stream failed: 502');
  });

  it('uses the mock when the key is missing', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('LLM_PROVIDER', 'openrouter');
    vi.stubEnv('SAFE_MODE', '0');
    vi.stubEnv('OPENROUTER_API_KEY', '');
    expect(createLLMProvider(loadServerConfig()).name).toBe('mock');
  });
});
