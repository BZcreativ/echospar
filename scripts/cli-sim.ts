import { createInterface } from 'node:readline';
import {
  CallStateEnum,
  DIFFICULTY_CONFIG,
  DifficultySchema,
  PERSONA_SPECS,
  VERDICT_LABELS,
  createInitialSessionState,
  smoothCaseStrength,
  toPublicSessionDoc,
  type CaseStrengthPoint,
  type SessionState,
} from '../packages/shared/src/index';
import { loadServerConfig } from '../apps/server/src/config';
import { createLLMProvider } from '../apps/server/src/ai/llm/index';
import { translateToFrench } from '../apps/server/src/ai/translate';
import { ShadowEvaluatorWorker } from '../apps/server/src/ai/evaluator';
import { buildPersonaSystemPrompt } from '../apps/server/src/ai/prompts';
import { countSpokenWords, findSpokenLineProblems } from '../apps/server/src/ai/spokenLine';
import { callerKeyFromTwilio } from '../apps/server/src/security/hash';
import { buildLanguageSwitchMessage, buildVoiceConfigMessage } from '../apps/server/src/voice/cr-config';
import { detectInitialLanguage } from '../apps/server/src/voice/twiml';
import { InterruptHistoryTracker } from '../apps/server/src/voice/interrupt';
import {
  applyEvalToState,
  detectLanguageSwitchRequest,
  isEndRequest,
  routeFromUtterance,
  transitionState,
  type EvalStepOutcome,
} from '../apps/server/src/state/machine';
import { finishSession } from '../apps/server/src/state/finish';
import { InMemoryCallerStore } from '../apps/server/src/store/callerStore';
import { NoopSessionDocWriter } from '../apps/server/src/store/sessionDoc';
import { formatSmsDebrief } from '../apps/server/src/messaging/debrief';

const config = loadServerConfig();
const llm = createLLMProvider(config);
const callerStore = new InMemoryCallerStore();
const docWriter = new NoopSessionDocWriter();
const evaluator = new ShadowEvaluatorWorker(llm);

interface SimCall {
  from: string;
  state: SessionState;
  tracker: InterruptHistoryTracker;
  strengthCurve: CaseStrengthPoint[];
  lastOutcome?: EvalStepOutcome;
}

async function dial(params: { sessionId: string; from: string; to: string }): Promise<SimCall> {
  const language = detectInitialLanguage(params.to);
  const callerKey = callerKeyFromTwilio(params.from, config.echoHashSalt);
  const prior = await callerStore.get(callerKey.hash);

  const state = createInitialSessionState({
    sessionId: params.sessionId,
    callSid: `CA-${params.sessionId}`,
    callerKey,
    language,
    priorWeakness: prior?.sessions[0]?.weakest_objection,
  });
  await docWriter.create(toPublicSessionDoc(state, { caseStrength: [], transcriptTail: '' }));
  transitionState(state, CallStateEnum.SWITCHBOARD);

  const opener =
    language === 'fr'
      ? PERSONA_SPECS.switchboard.frOpenerTemplate
      : PERSONA_SPECS.switchboard.openerTemplate;
  console.log(`[DIALED ${params.to} -> ${language.toUpperCase()} | Pairing #${state.pairingCode}]`);
  console.log(`[SWITCHBOARD] ${opener}`);
  return { from: params.from, state, tracker: new InterruptHistoryTracker(), strengthCurve: [] };
}

function patchThrough({ state }: SimCall, utterance: string): void {
  if (state.priorWeakness) {
    console.log(`[MEMORY HIT]  Recalled prior weakness: "${state.priorWeakness}"`);
  }

  const decision = routeFromUtterance(utterance, state.difficulty);
  state.persona = decision.persona;
  state.difficulty = decision.difficulty;
  state.topic = decision.topic;
  state.language = detectLanguageSwitchRequest(utterance) ?? state.language;
  transitionState(state, CallStateEnum.PATCHING);

  if (state.language === 'fr') {
    const langFrame = buildLanguageSwitchMessage('fr', state.persona);
    console.log(
      `[PATCHING]    L1 language -> transcription=${langFrame.transcriptionLanguage} tts=${langFrame.ttsLanguage}`,
    );
  }
  const cfgMsg = buildVoiceConfigMessage(config, state.persona, state.difficulty, state.language);
  console.log(
    `[PATCHING]    L1 config -> ttsProvider=${cfgMsg.language.ttsProvider} voice=${cfgMsg.language.voice} speechTimeout=${cfgMsg.session?.speechTimeout}`,
  );
  state.voiceSwapAcked = true;
  transitionState(state, CallStateEnum.SPARRING_ACTIVE);
}

async function npcReply({ state, tracker }: SimCall, interruptAfter?: string): Promise<string> {
  const { displayName, maxSpokenSentences } = PERSONA_SPECS[state.persona];
  const ac = new AbortController();
  let full = '';
  for await (const tok of llm.streamTurn({
    persona: state.persona,
    systemPrompt: buildPersonaSystemPrompt({
      persona: state.persona,
      difficulty: state.difficulty,
      language: state.language,
      topic: state.topic,
      priorWeakness: state.priorWeakness,
    }),
    history: tracker.getHistory(),
    maxSentences: maxSpokenSentences,
    signal: ac.signal,
  })) {
    full += tok;
    if (interruptAfter && full.includes(interruptAfter)) {
      ac.abort();
      tracker.handleInterrupt(interruptAfter);
      console.log(`[${displayName}] "${interruptAfter}..." [INTERRUPTED & TRIMMED]`);
      return full;
    }
  }
  tracker.commitAssistantTurn(full, false);
  console.log(`[${displayName}] ${full}`);
  return full;
}

async function takeTurn(call: SimCall, user: string, interruptAfter?: string): Promise<string> {
  const { state, tracker, strengthCurve } = call;
  state.language = detectLanguageSwitchRequest(user) ?? state.language;
  state.turnIndex += 1;
  tracker.beginUserTurn(user);
  call.lastOutcome = undefined;

  evaluator.enqueue(
    state.sessionId,
    {
      persona: state.persona,
      transcript: tracker.getHistory(),
      lastCallerTurn: user,
      turnIndex: state.turnIndex,
      priorWeaknesses: state.priorWeakness ? [state.priorWeakness] : [],
    },
    ({ evalResult, degraded }) => {
      if (degraded) return;
      call.lastOutcome = applyEvalToState(state, evalResult);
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
    },
  );

  const reply = await npcReply(call, interruptAfter);
  await evaluator.waitForIdle(state.sessionId);
  return reply;
}

async function endCall({ state, from }: SimCall, smsOptIn: boolean): Promise<void> {
  transitionState(state, CallStateEnum.VERDICT_WRAPUP);
  state.smsConsent = smsOptIn
    ? { granted: true, number: from, grantedAt: new Date().toISOString(), consentText: 'yes text it' }
    : { granted: false };

  const result = await finishSession(state, 'verdict', {
    callerStore,
    sessionDocWriter: docWriter,
    translateToFrench: llm.name === 'mock' ? undefined : (text) => translateToFrench(llm, text),
    sendSms: async (to, body) => {
      console.log(`\n[SMS DEBRIEF -> ${to}]\n${body}`);
    },
  });

  if (result.summary) {
    const publicDoc = docWriter.get(state.sessionId);
    const leaked = JSON.stringify(publicDoc ?? {}).includes(from);
    console.log(`\n[VERDICT]     ${VERDICT_LABELS[result.verdict!]} (${result.summary.caseStrength}/100)`);
    console.log(`[ZERO-PII]    Sync Doc leaks raw caller number? ${leaked}`);
    if (!smsOptIn) {
      console.log(`[SMS PREVIEW] (not sent, opt-in=false)\n${formatSmsDebrief(result.summary, state.language)}`);
    }
  }
}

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

  const call = await dial(params);
  console.log(`[CALLER]      ${params.switchboardUtterance}`);
  patchThrough(call, params.switchboardUtterance);
  for (const t of params.turns) {
    console.log(`\n[CALLER T${call.state.turnIndex + 1}]  ${t.user}`);
    await takeTurn(call, t.user, t.interruptAfter);
  }
  await endCall(call, params.smsOptIn);
}

function printLineCheck({ state }: SimCall, line: string): void {
  const problems = findSpokenLineProblems(line, PERSONA_SPECS[state.persona].maxSpokenSentences);
  const verdict = problems.length ? `PROBLEM: ${problems.join(', ')}` : 'ok';
  console.log(`  [LINE CHECK]  ${countSpokenWords(line)} words, ${verdict}`);
}

async function runInteractive(): Promise<void> {
  const rl = createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator]();
  let quit = false;
  /** Resolves to undefined once the user leaves or piped input runs out. */
  const ask = async (prompt: string): Promise<string | undefined> => {
    if (quit) return undefined;
    process.stdout.write(prompt);
    const { value, done } = await lines.next();
    quit = Boolean(done) || value.trim() === '/quit';
    if (quit) return undefined;
    if (!process.stdin.isTTY) console.log(value);
    return value.trim();
  };

  console.log('Hang up with "goodbye". /barge N cuts the last reply after N words. /quit leaves.');
  console.log('Every call comes from the same caller, so a second call is a rematch.');

  for (let n = 1; ; n++) {
    const setup = await ask('\nNew call, e.g. "fr ruthless" [en pressure]: ');
    if (setup === undefined) break;
    const options = setup.toLowerCase().split(/\s+/).filter(Boolean);
    const unknown = options.filter((o) => o !== 'en' && o !== 'fr' && !DifficultySchema.safeParse(o).success);
    if (unknown.length) {
      console.log(`Unknown option: ${unknown.join(', ')}. Use en or fr, and practice, pressure or ruthless.`);
      continue;
    }

    const call = await dial({
      sessionId: `sim-live-${n}`,
      from: '+447700900123',
      to: options.includes('fr') ? '+33600000000' : '+447000000000',
    });
    const { state, tracker } = call;
    state.difficulty = DifficultySchema.options.find((d) => options.includes(d)) ?? state.difficulty;

    let topic = await ask('[YOU] ');
    while (topic === '') topic = await ask('[YOU] ');
    if (topic === undefined) break;
    patchThrough(call, topic);
    tracker.beginUserTurn(topic);
    let reply = await npcReply(call);
    printLineCheck(call, reply);

    while (state.turnIndex < DIFFICULTY_CONFIG[state.difficulty].maxTurns) {
      const said = await ask(`\n[YOU T${state.turnIndex + 1}] `);
      if (said === undefined) break;
      if (said === '') continue;
      if (said.startsWith('/')) {
        const words = Number(said.match(/^\/barge (\d+)$/)?.[1]);
        if (!words || !reply) {
          console.log('Use /barge N once after a reply, or /quit.');
          continue;
        }
        const heard = reply.trim().split(/\s+/).slice(0, words).join(' ');
        tracker.handleInterrupt(heard);
        reply = '';
        console.log(`  [BARGE-IN]    history now ends at "${heard}"`);
        continue;
      }
      reply = await takeTurn(call, said);
      printLineCheck(call, reply);
      if (call.lastOutcome?.issueRuthlessWarning) console.log('  [RUTHLESS]    final warning');
      if (call.lastOutcome?.triggerRuthlessHangup) {
        console.log('  [RUTHLESS]    hangs up on you');
        break;
      }
      if (isEndRequest(said)) break;
    }
    await endCall(call, false);
  }
  rl.close();
}

async function main() {
  console.log(`EchoSpar Zero-Cost Bilingual CLI Simulator (LLM_PROVIDER=${llm.name}, TTS=${config.ttsProvider})`);

  if (process.argv.includes('--interactive')) {
    await runInteractive();
    return;
  }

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
