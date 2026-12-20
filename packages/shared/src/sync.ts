import { z } from 'zod';
import { CaseStrengthPointSchema, DimensionScoresSchema, VerdictSchema } from './evaluation';
import { DifficultySchema, PersonaIdSchema } from './personas';
import { SessionStateSchema } from './state';

export const CALLERS_SYNC_MAP_NAME = 'echospar:callers';
export const MAX_STORED_SESSIONS = 5;

export function syncSessionDocKey(sessionId: string): string {
  return `session:${sessionId}`;
}

export const SessionDocSchema = SessionStateSchema.extend({
  caseStrength: z.array(CaseStrengthPointSchema),
  transcriptTail: z.string().max(2000),
  verdict: VerdictSchema.optional(),
  smsStatus: z.enum(['none', 'sent', 'skipped', 'failed']).optional(),
});
export type SessionDoc = z.infer<typeof SessionDocSchema>;

export const CallerSessionSummarySchema = z.object({
  sessionId: z.string(),
  persona: PersonaIdSchema,
  difficulty: DifficultySchema,
  endedAt: z.string(),
  verdict: VerdictSchema,
  scores: DimensionScoresSchema,
  caseStrength: z.number().min(0).max(100),
  weakest_objection: z.string().max(280),
});
export type CallerSessionSummary = z.infer<typeof CallerSessionSummarySchema>;

export const CallerHistorySchema = z.object({
  callerKeyHash: z.string(),
  sessions: z.array(CallerSessionSummarySchema).max(MAX_STORED_SESSIONS),
  bestStrength: z.number().min(0).max(100),
  totalSessions: z.number().int().min(0),
});
export type CallerHistory = z.infer<typeof CallerHistorySchema>;
