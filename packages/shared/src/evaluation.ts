import { z } from 'zod';

export const DimensionScoresSchema = z.object({
  clarity: z.number().min(0).max(100),
  evidence: z.number().min(0).max(100),
  logic: z.number().min(0).max(100),
  resilience: z.number().min(0).max(100),
});
export type DimensionScores = z.infer<typeof DimensionScoresSchema>;

export const TurnEvalSchema = z.object({
  turn_index: z.number().int().min(0),
  scores: DimensionScoresSchema,
  case_strength: z.number().min(0).max(100),
  weakest_objection: z.string().min(1).max(280),
  evidence_quote: z.string().max(500),
  warning_flag: z.boolean(),
});
export type TurnEval = z.infer<typeof TurnEvalSchema>;

export const CaseStrengthPointSchema = z.object({
  turnIndex: z.number().int().min(0),
  raw: z.number().min(0).max(100),
  smoothed: z.number().min(0).max(100),
  at: z.string(),
});
export type CaseStrengthPoint = z.infer<typeof CaseStrengthPointSchema>;

export const VerdictSchema = z.enum(['convincing', 'promising', 'not_yet_convincing']);
export type Verdict = z.infer<typeof VerdictSchema>;

export const VERDICT_LABELS: Record<Verdict, string> = {
  convincing: 'Convincing',
  promising: 'Promising but incomplete',
  not_yet_convincing: 'Not yet convincing',
};

export function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampTurnEval(raw: TurnEval): TurnEval {
  return {
    ...raw,
    scores: {
      clarity: clampScore(raw.scores.clarity),
      evidence: clampScore(raw.scores.evidence),
      logic: clampScore(raw.scores.logic),
      resilience: clampScore(raw.scores.resilience),
    },
    case_strength: clampScore(raw.case_strength),
    weakest_objection: raw.weakest_objection.trim().slice(0, 280),
    evidence_quote: raw.evidence_quote.trim().slice(0, 500),
  };
}

/**
 * Exponential moving average smoothing for the live Case Strength Meter.
 * Prevents single-turn noise from whiplashing the gauge during demos.
 */
export function smoothCaseStrength(rawScore: number, previousSmoothed?: number): number {
  const clamped = clampScore(rawScore);
  if (previousSmoothed === undefined || !Number.isFinite(previousSmoothed)) {
    return clamped;
  }
  return clampScore(0.6 * clamped + 0.4 * previousSmoothed);
}

export function averageDimensionScores(scores: DimensionScores): number {
  return Math.round((scores.clarity + scores.evidence + scores.logic + scores.resilience) / 4);
}

/**
 * Explicit verdict precedence:
 *  - avg >= 75 AND min dimension >= 60 -> convincing
 *  - avg >= 50                         -> promising (including avg >= 75 with a weak dimension < 60)
 *  - avg < 50                          -> not_yet_convincing
 */
export function computeVerdict(scores: DimensionScores): Verdict {
  const avg = (scores.clarity + scores.evidence + scores.logic + scores.resilience) / 4;
  const min = Math.min(scores.clarity, scores.evidence, scores.logic, scores.resilience);
  if (avg >= 75 && min >= 60) return 'convincing';
  if (avg >= 50) return 'promising';
  return 'not_yet_convincing';
}
