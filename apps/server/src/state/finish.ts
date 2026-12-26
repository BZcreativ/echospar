import {
  CallStateEnum,
  averageDimensionScores,
  computeVerdict,
  toPublicSessionDoc,
  type CaseStrengthPoint,
  type CallerSessionSummary,
  type DimensionScores,
  type SessionState,
  type Verdict,
} from '@echospar/shared';
import type { CallerStore } from '../store/callerStore';
import type { SessionDocWriter } from '../store/sessionDoc';
import { formatSmsDebrief } from '../messaging/debrief';

export type FinishTrigger = 'verdict' | 'ws_close' | 'status_callback';

export interface FinishDependencies {
  callerStore: CallerStore;
  sessionDocWriter: SessionDocWriter;
  sendSms?: (to: string, body: string) => Promise<void>;
  /** Whether inbound texts reach the server, so the debrief may invite a reply. */
  canReplyBySms?: boolean;
  /** Evaluator notes are in English (D-11); this translates the one quoted in a French debrief. */
  translateToFrench?: (text: string) => Promise<string>;
  onCleanup?: (sessionId: string) => void;
  getExtras?: (sessionId: string) => { caseStrength: CaseStrengthPoint[]; transcriptTail: string };
}

export interface FinishResult {
  alreadyFinished: boolean;
  verdict?: Verdict;
  summary?: CallerSessionSummary;
  smsStatus: 'none' | 'sent' | 'skipped' | 'failed';
}

function defaultScores(state: SessionState): DimensionScores {
  return (
    state.lastEval?.scores ?? {
      clarity: 50,
      evidence: 50,
      logic: 50,
      resilience: 50,
    }
  );
}

/**
 * 3-way idempotent session finish (P0-3).
 * First trigger among `verdict`, `ws_close`, and `status_callback` claims `state.finishedAt`.
 * Subsequent triggers no-op so SMS debriefs never double-send and Sync history never duplicates.
 */
export async function finishSession(
  state: SessionState,
  trigger: FinishTrigger,
  deps: FinishDependencies,
): Promise<FinishResult> {
  if (state.finishedAt) {
    return { alreadyFinished: true, smsStatus: 'skipped' };
  }

  // Atomic synchronous claim before any await
  const endedAt = new Date().toISOString();
  state.finishedAt = endedAt;
  state.state = CallStateEnum.ENDED;
  state.armedSilenceTimer = false;

  const scores = defaultScores(state);
  const verdict = computeVerdict(scores);
  const strength = state.lastEval?.case_strength ?? averageDimensionScores(scores);
  const weakestObjection =
    state.lastEval?.weakest_objection ?? 'Defend your core claim with concrete evidence next time.';

  const summary: CallerSessionSummary = {
    sessionId: state.sessionId,
    persona: state.persona,
    difficulty: state.difficulty,
    endedAt,
    verdict,
    scores,
    caseStrength: strength,
    weakest_objection: weakestObjection,
  };

  if (state.forgetRequested) {
    await deps.callerStore.forget(state.callerKey.hash);
  } else {
    await deps.callerStore.appendSession(state.callerKey.hash, summary);
  }

  let smsStatus: FinishResult['smsStatus'] = 'none';
  if (state.smsConsent.granted && state.smsConsent.number && deps.sendSms) {
    try {
      const texted =
        state.language === 'fr' && deps.translateToFrench
          ? { ...summary, weakest_objection: await deps.translateToFrench(weakestObjection) }
          : summary;
      const body = formatSmsDebrief(texted, state.language, deps.canReplyBySms);
      await deps.sendSms(state.smsConsent.number, body);
      smsStatus = 'sent';
    } catch (err) {
      smsStatus = 'failed';
      console.warn(`[finishSession:${trigger}] SMS debrief failed (non-fatal):`, err);
    }
  } else if (state.smsConsent.granted) {
    smsStatus = 'skipped';
  }

  const extras = deps.getExtras?.(state.sessionId) ?? { caseStrength: [], transcriptTail: '' };
  await deps.sessionDocWriter.patch(
    state.sessionId,
    toPublicSessionDoc(state, {
      ...extras,
      verdict,
      smsStatus,
    }),
  );

  deps.onCleanup?.(state.sessionId);

  return { alreadyFinished: false, verdict, summary, smsStatus };
}
