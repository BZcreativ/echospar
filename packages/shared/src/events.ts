import type { TurnEval, Verdict } from './evaluation';
import type { Difficulty, PersonaId } from './personas';
import type { CallState } from './state';

export type SessionEvent =
  | { type: 'state_changed'; sessionId: string; from: CallState; to: CallState; at: string }
  | { type: 'persona_routed'; sessionId: string; persona: PersonaId; difficulty: Difficulty; topic: string }
  | { type: 'voice_swap_acked'; sessionId: string; persona: PersonaId; mode: 'l1_config' | 'l2_redirect' | 'timeout' }
  | { type: 'caller_interrupted'; sessionId: string; utteranceUntilInterrupt: string }
  | { type: 'eval_updated'; sessionId: string; evalResult: TurnEval; smoothedStrength: number }
  | { type: 'eval_degraded'; sessionId: string; turnIndex: number; reason: string }
  | { type: 'warning_issued'; sessionId: string; turnIndex: number }
  | { type: 'session_ended'; sessionId: string; verdict: Verdict; trigger: 'verdict' | 'ws_close' | 'status_callback' };
