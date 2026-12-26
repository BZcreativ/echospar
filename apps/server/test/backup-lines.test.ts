import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSONA_SPECS, type CallLanguage, type LLMProvider, type SparringPersonaId, type StreamTurnRequest } from '@echospar/shared';
import { withBackupLines } from '../src/ai/llm/backup';
import { createLLMProvider } from '../src/ai/llm/index';
import { buildPersonaSystemPrompt } from '../src/ai/prompts';
import { findSpokenLineProblems } from '../src/ai/spokenLine';
import { loadServerConfig } from '../src/config';

const request = (
  persona: SparringPersonaId,
  language: CallLanguage,
  signal = new AbortController().signal,
): StreamTurnRequest => ({
  persona,
  systemPrompt: buildPersonaSystemPrompt({ persona, difficulty: 'pressure', language }),
  history: [{ role: 'user', content: 'Hello' }],
  maxSentences: 2,
  signal,
});

const model = (streamTurn: LLMProvider['streamTurn']): LLMProvider => ({
  name: 'fake',
  streamTurn,
  evaluate: async () => Promise.reject(new Error('not used')),
});

async function read(stream: AsyncIterable<string>): Promise<string> {
  let text = '';
  for await (const token of stream) text += token;
  return text;
}

const waitForAbort = (signal: AbortSignal) => new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));

describe('when the model fails during a call', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it.each<[string, LLMProvider['streamTurn']]>([
    [
      'refuses',
      async function* () {
        throw new Error('HTTP 429');
      },
    ],
    ['says nothing', async function* () {}],
    [
      'hangs',
      async function* ({ signal }) {
        await waitForAbort(signal);
      },
    ],
  ])('the persona still answers, in the call language, if it %s', async (_name, streamTurn) => {
    const reply = withBackupLines(model(streamTurn), 30);
    expect(await read(reply(request('curie', 'en')))).toContain('Explain the physical mechanism');
    expect(await read(reply(request('curie', 'fr')))).toContain('Expliquez-moi le mécanisme');
  });

  it('keeps half a reply rather than starting another on top of it', async () => {
    const reply = withBackupLines(
      model(async function* () {
        yield 'Give me ';
        throw new Error('connection lost');
      }),
    );
    expect(await read(reply(request('curie', 'en')))).toBe('Give me ');
  });

  it('stays quiet when the caller has interrupted', async () => {
    const caller = new AbortController();
    const reply = withBackupLines(
      model(async function* ({ signal }) {
        await waitForAbort(signal);
      }),
    );
    const heard = read(reply(request('curie', 'en', caller.signal)));
    caller.abort();
    expect(await heard).toBe('');
  });
});

describe('SAFE_MODE', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each<[SparringPersonaId, CallLanguage]>([
    ['curie', 'en'],
    ['curie', 'fr'],
    ['socrates', 'en'],
    ['socrates', 'fr'],
    ['investor', 'en'],
    ['investor', 'fr'],
  ])('gives %s (%s) three different lines that are fit to be spoken', async (persona, language) => {
    vi.stubEnv('LLM_PROVIDER', 'gemini');
    vi.stubEnv('GEMINI_API_KEY', 'never-used');
    vi.stubEnv('SAFE_MODE', '1');
    const llm = createLLMProvider(loadServerConfig());
    const lines = [];
    for (let i = 0; i < 3; i++) lines.push(await read(llm.streamTurn(request(persona, language))));
    expect(new Set(lines).size).toBe(3);
    for (const line of lines) expect(findSpokenLineProblems(line, PERSONA_SPECS[persona].maxSpokenSentences)).toEqual([]);
  });
});
