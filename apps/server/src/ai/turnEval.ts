import { z } from 'zod';
import { TurnEvalSchema, averageDimensionScores, clampTurnEval, type TurnEval } from '@echospar/shared';

/** What the evaluator says the caller just did. Models judge this better than a bare warning flag. */
const TURN_KINDS = ['argument', 'concession', 'admission', 'goodbye', 'dodge', 'buzzwords', 'off_topic'] as const;
const WARNING_KINDS: ReadonlySet<string> = new Set(['dodge', 'buzzwords', 'off_topic']);

/** Models overshoot ranges and lengths; those are repaired. A missing or mistyped field is an error. */
const ModelTurnEvalSchema = TurnEvalSchema.extend({
  scores: z.object({ clarity: z.number(), evidence: z.number(), logic: z.number(), resilience: z.number() }),
  case_strength: z.number().default(0),
  weakest_objection: z.string().trim().min(1),
  evidence_quote: z.string().default(''),
  latest_turn_kind: z.enum(TURN_KINDS).optional().catch(undefined),
});

const score = { type: 'integer' };

/** Sent with each request: without it, garbled transcripts led to misspelled field names. */
export const TURN_EVAL_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'turn_index',
    'latest_turn_restated',
    'latest_turn_kind',
    'scores',
    'case_strength',
    'weakest_objection',
    'evidence_quote',
    'warning_flag',
  ],
  properties: {
    turn_index: { type: 'integer' },
    latest_turn_restated: { type: 'string' },
    latest_turn_kind: { type: 'string', enum: TURN_KINDS },
    scores: {
      type: 'object',
      additionalProperties: false,
      required: ['clarity', 'evidence', 'logic', 'resilience'],
      properties: { clarity: score, evidence: score, logic: score, resilience: score },
    },
    case_strength: score,
    weakest_objection: { type: 'string' },
    evidence_quote: { type: 'string' },
    warning_flag: { type: 'boolean' },
  },
};

export function readTurnEval(raw: unknown): TurnEval {
  const { latest_turn_kind: kind, ...parsed } = ModelTurnEvalSchema.parse(raw);
  const clamped = clampTurnEval(parsed);
  return {
    ...clamped,
    // The verdict comes from the four scores, so the meter must not tell another story
    case_strength: averageDimensionScores(clamped.scores),
    warning_flag: kind ? WARNING_KINDS.has(kind) : clamped.warning_flag,
  };
}

/** Reads the evaluator's reply, with or without a markdown fence around the JSON. */
export function parseTurnEval(content: string): TurnEval {
  return readTurnEval(JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi, '')));
}

const EMPTY_TURN_COST = 20;

/**
 * An empty turn costs some resilience, not the evidence already given: the verdict is read from
 * the last evaluation, so one stray remark would otherwise sink a well-defended case.
 */
export function carryCaseForward(latest: TurnEval, previous: TurnEval | undefined): TurnEval {
  if (!latest.warning_flag || !previous) return latest;
  // It may not answer the question asked, but new evidence is never a dodge
  if (latest.scores.evidence > previous.scores.evidence) return { ...latest, warning_flag: false };
  const scores = {
    ...previous.scores,
    resilience: Math.max(0, previous.scores.resilience - EMPTY_TURN_COST),
  };
  return {
    ...latest,
    scores,
    case_strength: averageDimensionScores(scores),
    weakest_objection: previous.weakest_objection,
  };
}
