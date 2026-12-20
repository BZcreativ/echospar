import {
  TurnEvalSchema,
  clampTurnEval,
  type EvaluateTurnRequest,
  type LLMProvider,
  type TurnEval,
} from '@echospar/shared';

export interface EvalOutcome {
  evalResult: TurnEval;
  degraded: boolean;
}

/**
 * Non-blocking Shadow Evaluator worker with per-session in-flight cap = 1 (P1-5).
 * Validates with Zod, clamps 0–100, retries ONCE on malformed output/error,
 * and falls back to carrying forward the previous turn's scores (`degraded: true`)
 * so the voice call and dashboard never break during demos.
 */
export class ShadowEvaluatorWorker {
  private readonly queues = new Map<string, Promise<void>>();
  private readonly lastGood = new Map<string, TurnEval>();

  constructor(private readonly provider: LLMProvider) {}

  enqueue(
    sessionId: string,
    req: EvaluateTurnRequest,
    onResult: (outcome: EvalOutcome) => Promise<void> | void,
  ): void {
    const prev = this.queues.get(sessionId) ?? Promise.resolve();
    const next = prev
      .then(async () => {
        const outcome = await this.runWithRetry(sessionId, req);
        await onResult(outcome);
      })
      .catch((err) => {
        console.warn(`[ShadowEvaluator:${sessionId}] unhandled error:`, err);
      });
    this.queues.set(sessionId, next);
  }

  async waitForIdle(sessionId: string): Promise<void> {
    await (this.queues.get(sessionId) ?? Promise.resolve());
  }

  clearSession(sessionId: string): void {
    this.queues.delete(sessionId);
    this.lastGood.delete(sessionId);
  }

  private async runWithRetry(sessionId: string, req: EvaluateTurnRequest): Promise<EvalOutcome> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await this.provider.evaluate(req);
        const parsed = TurnEvalSchema.safeParse(raw);
        if (!parsed.success) {
          throw new Error(`Invalid TurnEval schema: ${parsed.error.message}`);
        }
        const clamped = clampTurnEval(parsed.data);
        this.lastGood.set(sessionId, clamped);
        return { evalResult: clamped, degraded: false };
      } catch (err) {
        if (attempt === 1) {
          console.warn(`[ShadowEvaluator:${sessionId}] degraded after retry:`, err);
        }
      }
    }

    const fallback: TurnEval = this.lastGood.get(sessionId) ?? {
      turn_index: req.turnIndex,
      scores: { clarity: 50, evidence: 50, logic: 50, resilience: 50 },
      case_strength: 50,
      weakest_objection: 'Evaluation delayed — keep defending your core claim.',
      evidence_quote: req.lastCallerTurn.slice(0, 120),
      warning_flag: false,
    };

    return {
      evalResult: { ...fallback, turn_index: req.turnIndex },
      degraded: true,
    };
  }
}
