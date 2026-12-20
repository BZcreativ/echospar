import { describe, expect, it } from 'vitest';
import {
  CallerHistorySchema,
  TurnEvalSchema,
  canonicalizeE164,
  clampTurnEval,
  computeVerdict,
  smoothCaseStrength,
  syncSessionDocKey,
} from '../src/index';

describe('@echospar/shared contracts', () => {
  it('enforces explicit verdict precedence', () => {
    expect(computeVerdict({ clarity: 80, evidence: 75, logic: 80, resilience: 65 })).toBe('convincing');
    // avg = 75, but min = 55 (< 60) -> must resolve to promising, NOT convincing
    expect(computeVerdict({ clarity: 90, evidence: 55, logic: 80, resilience: 75 })).toBe('promising');
    expect(computeVerdict({ clarity: 55, evidence: 50, logic: 50, resilience: 45 })).toBe('promising');
    expect(computeVerdict({ clarity: 40, evidence: 45, logic: 49, resilience: 50 })).toBe('not_yet_convincing');
  });

  it('clamps and rounds out-of-range evaluator scores', () => {
    const clamped = clampTurnEval({
      turn_index: 2,
      scores: { clarity: 105.4, evidence: -10, logic: 72.6, resilience: Number.NaN },
      case_strength: 120,
      weakest_objection: '  No customer proof yet.  ',
      evidence_quote: '  We will figure out pricing later. ',
      warning_flag: false,
    });
    expect(clamped.scores).toEqual({ clarity: 100, evidence: 0, logic: 73, resilience: 0 });
    expect(clamped.case_strength).toBe(100);
    expect(clamped.weakest_objection).toBe('No customer proof yet.');
  });

  it('applies EMA smoothing for Case Strength Meter', () => {
    expect(smoothCaseStrength(70)).toBe(70);
    expect(smoothCaseStrength(40, 70)).toBe(52); // 0.6*40 + 0.4*70 = 52
    expect(smoothCaseStrength(90, 52)).toBe(75); // 0.6*90 + 0.4*52 = 74.8 -> 75
  });

  it('validates TurnEvalSchema and CallerHistorySchema caps', () => {
    const validEval = TurnEvalSchema.safeParse({
      turn_index: 1,
      scores: { clarity: 82, evidence: 55, logic: 78, resilience: 64 },
      case_strength: 70,
      weakest_objection: 'No distribution moat explained.',
      evidence_quote: 'Pivoted to features.',
      warning_flag: false,
    });
    expect(validEval.success).toBe(true);

    const tooManySessions = CallerHistorySchema.safeParse({
      callerKeyHash: 'abc1234567890abcdef',
      bestStrength: 80,
      totalSessions: 6,
      sessions: Array.from({ length: 6 }, (_, i) => ({
        sessionId: `s-${i}`,
        persona: 'curie',
        difficulty: 'pressure',
        endedAt: new Date().toISOString(),
        verdict: 'promising',
        scores: { clarity: 70, evidence: 60, logic: 65, resilience: 65 },
        caseStrength: 65,
        weakest_objection: 'Missing mechanism.',
      })),
    });
    expect(tooManySessions.success).toBe(false);
  });

  it('canonicalizes E.164 numbers and builds Sync keys', () => {
    expect(canonicalizeE164('0044 7700 900123')).toBe('+447700900123');
    expect(canonicalizeE164('+33 6 12 34 56 78')).toBe('+33612345678');
    expect(syncSessionDocKey('CA123')).toBe('session:CA123');
  });
});
