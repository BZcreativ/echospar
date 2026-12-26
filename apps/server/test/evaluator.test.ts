import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvaluateTurnRequest, LLMProvider, TurnEval } from '@echospar/shared';
import { ShadowEvaluatorWorker, type EvalOutcome } from '../src/ai/evaluator';
import { createLLMProvider } from '../src/ai/llm/index';
import { loadServerConfig } from '../src/config';

const reply = (over: Record<string, unknown> = {}) => ({
  turn_index: 1,
  latest_turn_kind: 'argument',
  scores: { clarity: 80, evidence: 70, logic: 70, resilience: 60 },
  case_strength: 70,
  weakest_objection: 'No cost figure supports the margin.',
  evidence_quote: '40 paying customers',
  warning_flag: false,
  ...over,
});

const turn = (turnIndex: number): EvaluateTurnRequest => ({
  persona: 'investor',
  transcript: [],
  lastCallerTurn: 'We have 40 paying customers.',
  turnIndex,
  priorWeaknesses: [],
});

/** Plays one call through the real OpenRouter adapter; each entry is what the model answers next. */
async function evaluate(...answers: Array<string | object>): Promise<EvalOutcome[]> {
  vi.stubEnv('LLM_PROVIDER', 'openrouter');
  vi.stubEnv('SAFE_MODE', '0');
  vi.stubEnv('OPENROUTER_API_KEY', 'test-key');
  const queue = answers.map((a) => (typeof a === 'string' ? a : JSON.stringify(a)));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ choices: [{ message: { content: queue.shift() ?? 'nothing left' } }] })),
  );
  const worker = new ShadowEvaluatorWorker(createLLMProvider(loadServerConfig()));
  const outcomes: EvalOutcome[] = [];
  for (let i = 1; queue.length; i++) {
    worker.enqueue('S1', turn(i), (outcome) => void outcomes.push(outcome));
    await worker.waitForIdle('S1');
  }
  return outcomes;
}

describe('Shadow Evaluator', () => {
  beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads JSON wrapped in a markdown fence', async () => {
    const [first] = await evaluate('```json\n' + JSON.stringify(reply()) + '\n```');
    expect(first).toMatchObject({ degraded: false, evalResult: { case_strength: 70 } });
  });

  it('asks again once when the JSON is broken', async () => {
    const outcomes = await evaluate('{"turn_index": 1, "sco', reply());
    expect(outcomes).toEqual([expect.objectContaining({ degraded: false })]);
  });

  it('carries the last scores forward, marked degraded, when both attempts fail', async () => {
    const [first, second] = await evaluate(reply(), 'sorry', 'sorry again');
    expect(second).toMatchObject({ degraded: true, evalResult: { turn_index: 2, scores: first!.evalResult.scores } });
  });

  it('clamps out-of-range scores and overlong text instead of rejecting them', async () => {
    const [first] = await evaluate(
      reply({ scores: { clarity: 140, evidence: -5, logic: 70.4, resilience: 60 }, weakest_objection: 'x'.repeat(400) }),
    );
    expect(first).toMatchObject({
      degraded: false,
      evalResult: { scores: { clarity: 100, evidence: 0, logic: 70, resilience: 60 } },
    });
    expect(first!.evalResult.weakest_objection).toHaveLength(280);
  });

  it('keeps the meter in line with the four scores and numbers the turns itself', async () => {
    const [first] = await evaluate(reply({ case_strength: 12, turn_index: 9 }));
    expect(first!.evalResult).toMatchObject({ case_strength: 70, turn_index: 1 });
  });

  it.each([
    ['argument', false],
    ['concession', false],
    ['admission', false],
    ['goodbye', false],
    ['dodge', true],
    ['buzzwords', true],
    ['off_topic', true],
  ])('after a turn judged "%s", warns the caller: %s', async (kind, warned) => {
    const [first] = await evaluate(reply({ latest_turn_kind: kind, warning_flag: !warned }));
    expect(first!.evalResult.warning_flag).toBe(warned);
  });

  it('does not let an off-topic remark erase a well-defended case', async () => {
    const zero = { clarity: 0, evidence: 0, logic: 0, resilience: 0 };
    const [, second] = await evaluate(
      reply(),
      reply({ latest_turn_kind: 'off_topic', scores: zero, weakest_objection: 'Asked for a recipe.' }),
    );
    expect(second!.evalResult).toMatchObject({
      scores: { clarity: 80, evidence: 70, logic: 70, resilience: 40 },
      weakest_objection: 'No cost figure supports the margin.',
    });
  });

  it('does not treat new evidence as a dodge, even when it ignores the question', async () => {
    const scores = { clarity: 80, evidence: 85, logic: 70, resilience: 50 };
    const [, second] = await evaluate(reply(), reply({ latest_turn_kind: 'dodge', scores }));
    expect(second!.evalResult).toMatchObject({ scores, warning_flag: false });
  });

  it('moves on to the next turn when a callback fails', async () => {
    const llm = { evaluate: async () => reply() as TurnEval } as unknown as LLMProvider;
    const worker = new ShadowEvaluatorWorker(llm);
    const seen = vi.fn();
    worker.enqueue('S1', turn(1), () => {
      throw new Error('dashboard is down');
    });
    worker.enqueue('S1', turn(2), seen);
    await worker.waitForIdle('S1');
    expect(seen).toHaveBeenCalledOnce();
  });
});
