import { z } from 'zod';
import { CaseStrengthPointSchema, DimensionScoresSchema, TurnEvalSchema, VerdictSchema } from './evaluation';
import { CallLanguageSchema, DifficultySchema, PersonaIdSchema } from './personas';
import { CallStateSchema, type SessionState } from './state';

export const CALLERS_SYNC_MAP_NAME = 'echospar:callers';
export const ACTIVE_SESSION_DOC_NAME = 'echospar:active-session';
export const MAX_STORED_SESSIONS = 5;

export function syncSessionDocKey(sessionId: string): string {
  return `session:${sessionId}`;
}

export const ActiveSessionPointerSchema = z.object({
  sessionId: z.string().min(1),
  pairingCode: z.string().length(4),
  persona: PersonaIdSchema,
  language: CallLanguageSchema,
  updatedAt: z.string(),
});
export type ActiveSessionPointer = z.infer<typeof ActiveSessionPointerSchema>;

/**
 * Zero-PII public Twilio Sync Document shape.
 * By design, NEVER contains `callerKey.canonical` (raw phone/identity) or `smsConsent.number`
 * because Twilio `SyncGrant` scopes to the Sync Service rather than individual Document keys.
 */
export const SessionDocSchema = z.object({
  sessionId: z.string().min(1),
  callSid: z.string().min(1),
  callerKind: z.enum(['pstn', 'client']),
  callerHash: z.string().min(16),
  state: CallStateSchema,
  persona: PersonaIdSchema,
  difficulty: DifficultySchema,
  language: CallLanguageSchema,
  pairingCode: z.string().length(4),
  topic: z.string().max(300).optional(),
  turnIndex: z.number().int().min(0),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  voiceSwapAcked: z.boolean(),
  warningIssued: z.boolean(),
  smsConsentGranted: z.boolean(),
  evalDegraded: z.boolean(),
  lastEval: TurnEvalSchema.optional(),
  priorWeakness: z.string().max(280).optional(),
  caseStrength: z.array(CaseStrengthPointSchema),
  transcriptTail: z.string().max(2000),
  verdict: VerdictSchema.optional(),
  smsStatus: z.enum(['none', 'sent', 'skipped', 'failed']).optional(),
});
export type SessionDoc = z.infer<typeof SessionDocSchema>;

/**
 * Deterministic Zero-PII sanitizer applied before EVERY write to Twilio Sync.
 */
export function toPublicSessionDoc(
  state: SessionState,
  extras: {
    caseStrength: SessionDoc['caseStrength'];
    transcriptTail: string;
    verdict?: SessionDoc['verdict'];
    smsStatus?: SessionDoc['smsStatus'];
  },
): SessionDoc {
  return {
    sessionId: state.sessionId,
    callSid: state.callSid,
    callerKind: state.callerKey.kind,
    callerHash: state.callerKey.hash,
    state: state.state,
    persona: state.persona,
    difficulty: state.difficulty,
    language: state.language,
    pairingCode: state.pairingCode,
    topic: state.topic,
    turnIndex: state.turnIndex,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    voiceSwapAcked: state.voiceSwapAcked,
    warningIssued: state.warningIssued,
    smsConsentGranted: state.smsConsent.granted,
    evalDegraded: state.evalDegraded,
    lastEval: state.lastEval,
    priorWeakness: state.priorWeakness,
    caseStrength: extras.caseStrength,
    transcriptTail: extras.transcriptTail.slice(-2000),
    verdict: extras.verdict,
    smsStatus: extras.smsStatus,
  };
}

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
