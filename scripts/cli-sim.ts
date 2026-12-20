import {
  CallStateEnum,
  PERSONA_SPECS,
  VERDICT_LABELS,
  createInitialSessionState,
  smoothCaseStrength,
  toPublicSessionDoc,
  type CaseStrengthPoint,
} from '../packages/shared/src/index';
import { loadServerConfig } from '../apps/server/src/config';
import { createLLMProvider } from '../apps/server/src/ai/llm/index';
import { ShadowEvaluatorWorker } from '../apps/server/src/ai/evaluator';
import { buildPersonaSystemPrompt } from '../apps/server/src/ai/prompts';
import { callerKeyFromTwilio } from '../apps/server/src/security/hash';
import { buildLanguageSwitchMessage, buildVoiceConfigMessage } from '../apps/server/src/voice/cr-config';
import { detectInitialLanguage } from '../apps/server/src/voice/twiml';
import { InterruptHistoryTracker } from '../apps/server/src/voice/interrupt';
import { applyEvalToState, routeFromUtterance, transitionState } from '../apps/server/src/state/machine';
import { finishSession } from '../apps/server/src/state/finish';
import { InMemoryCallerStore } from '../apps/server/src/store/callerStore';
import { NoopSessionDocWriter } from '../apps/server/src/store/sessionDoc';
import { formatSmsDebrief } from '../apps/server/src/messaging/debrief';

const config = loadServerConfig();
const llm = createLLMProvider(config);
const callerStore = new InMemoryCallerStore();
const docWriter = new NoopSessionDocWriter();
const evaluator = new ShadowEvaluatorWorker(llm);

async function runCall(params: {
  label: string;
  sessionId: string;
  from: string;
  to: string;
  switchboardUtterance: string;
  turns: Array<{ user: string; interruptAfter?: string }>;
  smsOptIn: boolean;
}) {
  console.log(`\n========================================`);
  console.log(` ${params.label}`);
  console.log(`========================================`);

  const language = detectInitialLanguage(params.to);
  const callerKey = callerKeyFromTwilio(params.from, config.echoHashSalt);
  const prior = await callerStore.get(callerKey.hash);
  const priorWeakness = prior?.sessions[0]?.weakest_objection;

  const state = createInitialSessionState({
    sessionId: params.sessionId,
    callSid: `CA-${params.sessionId}`,
    callerKey,
    language,
    priorWeakness,
  });
  await docWriter.create(toPublicSessionDoc(state, { caseStrength: [], transcriptTail: '' }));
  transitionState(state, CallStateEnum.SWITCHBOARD);

  const opener =
    language === 'fr'
      ? PERSONA_SPECS.switchboard.frOpenerTemplate
      : PERSONA_SPECS.switchboard.openerTemplate;
  console.log(`[DIALED ${params.to} -> ${language.toUpperCase()} | Pairing #${state.pairingCode}]`);
  console.log(`[SWITCHBOARD] ${opener}`);
  console.log(`[CALLER]      ${params.switchboardUtterance}`);
  if (priorWeakness) {
    console.log(`[MEMORY HIT]  Recalled prior weakness: "${priorWeakness}"`);
  }

  const decision = routeFromUtterance(params.switchboardUtterance, state.difficulty);
  state.persona = decision.persona;
  state.difficulty = decision.difficulty;
  state.topic = decision.topic;
  transitionState(state, CallStateEnum.PATCHING);

  if (language === 'fr') {
    const langFrame = buildLanguageSwitchMessage('fr', state.persona);
    console.log(
      `[PATCHING]    L1 language -> transcription=${langFrame.transcriptionLanguage} tts=${langFrame.ttsLanguage}`,
    );
  }
  const cfgMsg = buildVoiceConfigMessage(config, state.persona, state.difficulty, language);
  console.log(
    `[PATCHING]    L1 config -> ttsProvider=${cfgMsg.language.ttsProvider} voice=${cfgMsg.language.voice} speechTimeout=${cfgMsg.session?.speechTimeout}`,
  );
  state.voiceSwapAcked = true;
  transitionState(state, CallStateEnum.SPARRING_ACTIVE);

  const tracker = new InterruptHistoryTracker();
  const strengthCurve: CaseStrengthPoint[] = [];

  for (const t of params.turns) {
    state.turnIndex += 1;
    tracker.beginUserTurn(t.user);
    console.log(`\n[CALLER T${state.turnIndex}]  ${t.user}`);

    evaluator.enqueue(
      state.sessionId,
      {
        persona: state.persona,
        transcript: tracker.getHistory(),
        lastCallerTurn: t.user,
        turnIndex: state.turnIndex,
        priorWeaknesses: priorWeakness ? [priorWeakness] : [],
      },
      async ({ evalResult, degraded }) => {
        if (!degraded) {
          applyEvalToState(state, evalResult);
          const prev = strengthCurve[strengthCurve.length - 1]?.smoothed;
          const smoothed = smoothCaseStrength(evalResult.case_strength, prev);
          strengthCurve.push({
            turnIndex: evalResult.turn_index,
            raw: evalResult.case_strength,
            smoothed,
            at: new Date().toISOString(),
          });
          console.log(
            `  [SHADOW EVAL] raw=${evalResult.case_strength} ema=${smoothed} | C=${evalResult.scores.clarity} E=${evalResult.scores.evidence} L=${evalResult.scores.logic} R=${evalResult.scores.resilience}`,
          );
          console.log(`  [OBJECTION]   ${evalResult.weakest_objection}`);
        }
      },
    );

    const sysPrompt = buildPersonaSystemPrompt({
      persona: state.persona,
      difficulty: state.difficulty,
      language,
      topic: state.topic,
      priorWeakness: state.turnIndex === 1 ? priorWeakness : undefined,
    });

    const ac = new AbortController();
    let full = '';
    for await (const tok of llm.streamTurn({
      persona: state.persona,
      systemPrompt: sysPrompt,
      history: tracker.getHistory(),
      maxSentences: PERSONA_SPECS[state.persona].maxSpokenSentences,
      signal: ac.signal,
    })) {
      full += tok;
      if (t.interruptAfter && full.includes(t.interruptAfter)) {
        ac.abort();
        tracker.handleInterrupt(t.interruptAfter);
        console.log(
          `[${PERSONA_SPECS[state.persona].displayName}] "${t.interruptAfter}..." [INTERRUPTED & TRIMMED]`,
        );
        break;
      }
    }

    if (!ac.signal.aborted) {
      tracker.commitAssistantTurn(full, false);
      console.log(`[${PERSONA_SPECS[state.persona].displayName}] ${full}`);
    }

    await evaluator.waitForIdle(state.sessionId);
  }

  transitionState(state, CallStateEnum.VERDICT_WRAPUP);
  state.smsConsent = params.smsOptIn
    ? { granted: true, number: params.from, grantedAt: new Date().toISOString(), consentText: 'yes text it' }
    : { granted: false };

  const result = await finishSession(state, 'verdict', {
    callerStore,
    sessionDocWriter: docWriter,
    sendSms: async (to, body) => {
      console.log(`\n[SMS DEBRIEF -> ${to}]\n${body}`);
    },
  });

  if (result.summary) {
    const publicDoc = docWriter.get(state.sessionId);
    const leaked = JSON.stringify(publicDoc ?? {}).includes(params.from);
    console.log(`\n[VERDICT]     ${VERDICT_LABELS[result.verdict!]} (${result.summary.caseStrength}/100)`);
    console.log(`[ZERO-PII]    Sync Doc leaks raw caller number? ${leaked}`);
    if (!params.smsOptIn) {
      console.log(`[SMS PREVIEW] (not sent, opt-in=false)\n${formatSmsDebrief(result.summary, language)}`);
    }
  }
}

async function main() {
  console.log(`EchoSpar Zero-Cost Bilingual CLI Simulator (LLM_PROVIDER=${llm.name}, TTS=${config.ttsProvider})`);

  await runCall({
    label: 'CALL 1 — UK Line (+44 EN, Professor Curie + Barge-In)',
    sessionId: 'sim-call-1',
    from: '+447700900123',
    to: '+447000000000',
    switchboardUtterance: 'I want to defend my quantum thesis under pressure',
    turns: [
      {
        user: 'My thesis uses superconducting qubits to improve coherence via surface codes.',
        interruptAfter: 'physical mechanism',
      },
      {
        user: 'In our pilot we measured 94% fidelity across 1200 cycles because the error threshold stayed below 1%.',
      },
    ],
    smsOptIn: true,
  });

  await runCall({
    label: 'CALL 2 — French Line (+33 FR, Bilingual Rematch Recalling Weakest Objection)',
    sessionId: 'sim-call-2',
    from: '+447700900123',
    to: '+33600000000',
    switchboardUtterance: 'Revanche avec Professor Curie sur ma thèse quantique sous pression',
    turns: [
      {
        user: 'La dernière fois vous demandiez la limite : au-dessus de 45 millikelvin le bruit thermique provoque une chute de 12% car les cycles de cohérence se dégradent.',
      },
    ],
    smsOptIn: false,
  });

  console.log('\nSimulation complete ($0.00 Twilio spend).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
