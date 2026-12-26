import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInitialSessionState,
  type CallLanguage,
  type LLMProvider,
  type StreamTurnRequest,
} from '@echospar/shared';
import { translateToFrench } from '../src/ai/translate';
import { callerKeyFromTwilio } from '../src/security/hash';
import { finishSession } from '../src/state/finish';
import { InMemoryCallerStore } from '../src/store/callerStore';
import { NoopSessionDocWriter } from '../src/store/sessionDoc';

const ENGLISH = 'No measured result supports the claim.';
const FRENCH = 'Aucun résultat mesuré ne soutient cette affirmation.';

function fakeLlm(streamTurn: (req: StreamTurnRequest) => AsyncIterable<string>): LLMProvider {
  return {
    name: 'fake',
    streamTurn,
    evaluate: async () => {
      throw new Error('not used');
    },
  };
}

const translator = () =>
  fakeLlm(async function* () {
    yield 'Aucun résultat mesuré ';
    yield 'ne soutient cette affirmation.\n';
  });

async function finishCall(language: CallLanguage, llm: LLMProvider) {
  const callerKey = callerKeyFromTwilio('+33612345678', 'salt');
  const state = createInitialSessionState({ sessionId: 'S1', callSid: 'CA1', callerKey });
  state.language = language;
  state.smsConsent = { granted: true, number: '+33612345678' };
  state.lastEval = {
    turn_index: 1,
    scores: { clarity: 70, evidence: 50, logic: 60, resilience: 60 },
    case_strength: 60,
    weakest_objection: ENGLISH,
    evidence_quote: '',
    warning_flag: false,
  };
  const callerStore = new InMemoryCallerStore();
  const texts: string[] = [];
  const result = await finishSession(state, 'verdict', {
    callerStore,
    sessionDocWriter: new NoopSessionDocWriter(),
    sendSms: async (_to, body) => void texts.push(body),
    translateToFrench: (text) => translateToFrench(llm, text, 50),
  });
  const saved = (await callerStore.get(callerKey.hash))?.sessions[0]?.weakest_objection;
  return { result, texts, saved, evalNote: state.lastEval.weakest_objection };
}

describe('the weakest point in a French score text', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('is in French, while the history and dashboard keep the English note', async () => {
    const { texts, saved, evalNote, result } = await finishCall('fr', translator());
    expect(texts).toEqual([expect.stringContaining(`Point faible : ${FRENCH}\n`)]);
    expect([saved, evalNote, result.summary?.weakest_objection]).toEqual([ENGLISH, ENGLISH, ENGLISH]);
  });

  it('leaves English texts alone', async () => {
    const { texts } = await finishCall('en', translator());
    expect(texts).toEqual([expect.stringContaining(`Weakest point: ${ENGLISH}`)]);
  });

  it.each<[string, LLMProvider]>([
    [
      'fails',
      fakeLlm(async function* () {
        yield 'Aucun';
        throw new Error('HTTP 503');
      }),
    ],
    ['returns nothing', fakeLlm(async function* () {})],
    [
      'rambles',
      fakeLlm(async function* () {
        yield 'bla '.repeat(200);
      }),
    ],
    [
      'is cut off by the time limit',
      fakeLlm(async function* ({ signal }) {
        yield 'Aucun';
        await new Promise((resolve) => signal.addEventListener('abort', resolve));
      }),
    ],
  ])('falls back to English and still texts when the translation %s', async (_name, llm) => {
    const { texts, result } = await finishCall('fr', llm);
    expect(result.smsStatus).toBe('sent');
    expect(texts).toEqual([expect.stringContaining(`Point faible : ${ENGLISH}\n`)]);
  });
});
