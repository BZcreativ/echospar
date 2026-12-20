import { z } from 'zod';
import { TurnEvalSchema } from './evaluation';
import { CallerKeySchema } from './identity';
import { DifficultySchema, PersonaIdSchema } from './personas';

export const CallStateSchema = z.enum([
  'CONNECTED',
  'SWITCHBOARD',
  'PATCHING',
  'SPARRING_ACTIVE',
  'VERDICT_WRAPUP',
  'ENDED',
]);
export type CallState = z.infer<typeof CallStateSchema>;

export const CallStateEnum = {
  CONNECTED: 'CONNECTED',
  SWITCHBOARD: 'SWITCHBOARD',
  PATCHING: 'PATCHING',
  SPARRING_ACTIVE: 'SPARRING_ACTIVE',
  VERDICT_WRAPUP: 'VERDICT_WRAPUP',
  ENDED: 'ENDED',
} as const satisfies Record<CallState, CallState>;

export const SmsConsentSchema = z.object({
  granted: z.boolean(),
  number: z.string().optional(),
  grantedAt: z.string().optional(),
  consentText: z.string().optional(),
});
export type SmsConsent = z.infer<typeof SmsConsentSchema>;

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  status?: 'completed' | 'incomplete';
}

export const SessionStateSchema = z.object({
  sessionId: z.string().min(1),
  callSid: z.string().min(1),
  callerKey: CallerKeySchema,
  state: CallStateSchema,
  persona: PersonaIdSchema,
  difficulty: DifficultySchema,
  topic: z.string().max(300).optional(),
  turnIndex: z.number().int().min(0),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  voiceSwapAcked: z.boolean(),
  armedSilenceTimer: z.boolean(),
  warningIssued: z.boolean(),
  warningTurn: z.number().int().min(0).optional(),
  consecutiveLowTurns: z.number().int().min(0),
  smsConsent: SmsConsentSchema,
  evalDegraded: z.boolean(),
  lastEval: TurnEvalSchema.optional(),
  priorWeakness: z.string().max(280).optional(),
  forgetRequested: z.boolean().optional(),
});
export type SessionState = z.infer<typeof SessionStateSchema>;

export function createInitialSessionState(params: {
  sessionId: string;
  callSid: string;
  callerKey: SessionState['callerKey'];
  difficulty?: SessionState['difficulty'];
  priorWeakness?: string;
}): SessionState {
  return {
    sessionId: params.sessionId,
    callSid: params.callSid,
    callerKey: params.callerKey,
    state: CallStateEnum.CONNECTED,
    persona: 'switchboard',
    difficulty: params.difficulty ?? 'pressure',
    turnIndex: 0,
    startedAt: new Date().toISOString(),
    voiceSwapAcked: false,
    armedSilenceTimer: false,
    warningIssued: false,
    consecutiveLowTurns: 0,
    smsConsent: { granted: false },
    evalDegraded: false,
    priorWeakness: params.priorWeakness,
  };
}
