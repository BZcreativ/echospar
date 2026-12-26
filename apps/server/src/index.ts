import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import Twilio from 'twilio';
import {
  MemoryPromptBuilder,
  SMSChannel,
  TAC,
  TACConfig,
  TACServer,
  VoiceChannel,
  createLogger,
  type ConversationId,
} from 'twilio-agent-connect';
import {
  CallStateEnum,
  DIFFICULTY_CONFIG,
  PERSONA_SPECS,
  createInitialSessionState,
  isClientIdentity,
  smoothCaseStrength,
  syncSessionDocKey,
  toPublicSessionDoc,
  type CallLanguage,
  type CaseStrengthPoint,
  type SessionState,
  type SparringPersonaId,
} from '@echospar/shared';
import { loadServerConfig } from './config';
import { createLLMProvider } from './ai/llm/index';
import { withBackupLines } from './ai/llm/backup';
import { ShadowEvaluatorWorker } from './ai/evaluator';
import { composePromptWithMemory } from './ai/memory';
import { translateToFrench } from './ai/translate';
import { callerKeyFromTwilio } from './security/hash';
import { resolveWebhookUrl, verifyTwilioWebhookSignature } from './security/signature';
import { mintWsToken, verifyWsToken } from './security/wsToken';
import { CallLimiter } from './security/limits';
import { buildConversationRelayOptions, detectInitialLanguage } from './voice/twiml';
import { logInfoFrames, sendLanguageAndVoiceSwap, watchRelayFrames } from './voice/cr-config';
import { InterruptHistoryTracker } from './voice/interrupt';
import { guardGreeting } from './voice/greeting';
import { LatencyTracker, onFirstToken } from './voice/latency';
import { SilenceWatchdog, silenceGoodbye, switchboardNudge } from './voice/silence';
import { estimateSpeechMs } from './voice/speech';
import {
  applyEvalToState,
  detectLanguageSwitchRequest,
  isEndRequest,
  isForgetMeRequest,
  parseSmsConsent,
  routeFromUtterance,
  transitionState,
} from './state/machine';
import { finishSession } from './state/finish';
import { createSmsSender } from './messaging/sender';
import { InMemoryCallerStore, TwilioSyncCallerStore, type CallerStore } from './store/callerStore';
import { NoopSessionDocWriter, TwilioSyncSessionDocWriter, type SessionDocWriter } from './store/sessionDoc';

interface LiveCallContext {
  state: SessionState;
  history: InterruptHistoryTracker;
  silence: SilenceWatchdog;
  caseStrength: CaseStrengthPoint[];
  maxDurationTimer: NodeJS.Timeout;
  rawPhone?: string;
  /** Set by the evaluator, which can answer after the reply; spoken at the next safe point. */
  warningDue: boolean;
  hangupDue: boolean;
  consentRepeated: boolean;
  /** Estimated speaking time of everything sent in the current turn. */
  spokenMs: number;
  nudged: boolean;
  /** When Twilio's latest final transcript arrived. */
  promptAt: number;
  /** Pending hang-up: the goodbye is being spoken and further speech is ignored. */
  hangupTimer?: NodeJS.Timeout;
}

interface PendingSetupInfo {
  callSid: string;
  sessionId: string;
  from: string;
  to?: string;
  language: CallLanguage;
  greeting?: string;
  rawPhone?: string;
  token?: string;
  verified: boolean;
}

const config = loadServerConfig();
const llm = createLLMProvider(config);
const streamReply = withBackupLines(llm);
const evaluator = new ShadowEvaluatorWorker(llm);
const limiter = new CallLimiter({
  maxConcurrentCalls: config.maxConcurrentCalls,
  maxCallsPerCallerHour: config.maxCallsPerCallerHour,
  maxCallDurationSeconds: config.maxCallDurationSeconds,
});

const hasTwilioCreds = Boolean(config.twilioAccountSid && config.twilioAuthToken);
const twilioClient = hasTwilioCreds ? Twilio(config.twilioAccountSid, config.twilioAuthToken) : null;
const useSync = Boolean(twilioClient && config.twilioSyncServiceSid);

const callerStore: CallerStore = useSync
  ? new TwilioSyncCallerStore(twilioClient!, config.twilioSyncServiceSid)
  : new InMemoryCallerStore();

const sessionDocWriter: SessionDocWriter = useSync
  ? new TwilioSyncSessionDocWriter(twilioClient!, config.twilioSyncServiceSid)
  : new NoopSessionDocWriter();

const liveCalls = new Map<string, LiveCallContext>();
const callSidToSessionId = new Map<string, string>();
const pairingCodeToSessionId = new Map<string, string>();
const pendingSetups = new Map<string, PendingSetupInfo>();
const latency = new LatencyTracker();

async function terminateCall(
  callSid: string,
  conversationId?: string,
  socket?: ReturnType<typeof voiceChannel.getWebsocket>,
): Promise<void> {
  if (twilioClient && callSid.startsWith('CA')) {
    try {
      await twilioClient.calls(callSid).update({ status: 'completed' });
      return;
    } catch (err) {
      console.warn(`[terminateCall:${callSid}] REST hangup failed, falling back to WS close:`, err);
    }
  }
  const ws = socket ?? (conversationId ? voiceChannel.getWebsocket(conversationId as never) : null);
  if (ws && ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify({ type: 'end' }));
  }
}

/**
 * Sends a fixed line. Unlike `sendStreamingResponse`, `sendResponse` leaves TAC's stream task
 * open, so a barge-in still cancels the LLM reply streamed after it in the same turn.
 */
async function speak(conversationId: ConversationId, text: string): Promise<void> {
  const ctx = liveCalls.get(conversationId);
  if (ctx) ctx.spokenMs += estimateSpeechMs(text);
  await voiceChannel.sendResponse(conversationId, text);
}

/** Says goodbye, then finishes and hangs up once Twilio has had time to speak it. */
async function sayGoodbye(ctx: LiveCallContext, conversationId: ConversationId, text: string): Promise<void> {
  ctx.silence.cancel();
  // The goodbye may be queued behind a reply that is still being spoken
  const speechMs = ctx.spokenMs + estimateSpeechMs(text);
  ctx.hangupTimer = setTimeout(() => {
    const { callSid } = ctx.state;
    void finishSession(ctx.state, 'verdict', finishDeps)
      .catch((err) => console.warn(`[sayGoodbye:${callSid}] finish failed:`, err))
      .then(() => terminateCall(callSid, conversationId));
  }, speechMs);
  await speak(conversationId, text);
}

/** First silence: prompt the caller. Second in a row: end the call rather than bill dead air. */
async function handleSilence(ctx: LiveCallContext, conversationId: ConversationId): Promise<void> {
  const fr = ctx.state.language === 'fr';
  ctx.spokenMs = 0;
  // Once the debate is over with no text to offer, there is nothing left to prompt for
  const nothingToAsk = ctx.state.state === CallStateEnum.VERDICT_WRAPUP && !sendSms;
  if (ctx.nudged || nothingToAsk) {
    transitionState(ctx.state, CallStateEnum.VERDICT_WRAPUP);
    await sayGoodbye(ctx, conversationId, silenceGoodbye(ctx.state.language));
    return;
  }

  ctx.nudged = true;
  let line: string;
  if (ctx.state.state === CallStateEnum.VERDICT_WRAPUP) {
    line = smsQuestion(ctx);
  } else if (ctx.state.persona === 'switchboard') {
    line = switchboardNudge(ctx.state.language);
  } else {
    line = fr ? SILENCE_NUDGES[ctx.state.persona].fr : SILENCE_NUDGES[ctx.state.persona].en;
  }
  ctx.history.addAgentLine(line);
  await speak(conversationId, line);
  ctx.silence.startWaiting(ctx.spokenMs);
}

const SILENCE_NUDGES: Record<SparringPersonaId, { en: string; fr: string }> = {
  curie: {
    en: 'Silence is not evidence. Take your best argument and state it simply.',
    fr: 'Le silence n’est pas une preuve. Prenez votre meilleur argument et dites-le simplement.',
  },
  socrates: {
    en: 'You hesitate. Which part of my question troubles you?',
    fr: 'Vous hésitez. Quelle partie de ma question vous trouble ?',
  },
  investor: {
    en: 'I am still waiting. Do you have an answer, or should I assume you do not?',
    fr: 'J’attends toujours. Avez-vous une réponse, ou dois-je comprendre que non ?',
  },
};

async function warnCaller(ctx: LiveCallContext, conversationId: ConversationId): Promise<void> {
  ctx.warningDue = false;
  // Counted from when the caller hears it, so they always get one more answer
  ctx.state.warningTurn = ctx.state.turnIndex;
  await speak(
    conversationId,
    ctx.state.language === 'fr'
      ? 'Dernier avertissement : donnez-moi une preuve concrète, ou je raccroche.'
      : 'Final warning: give me concrete proof, or this call is over.',
  );
}

async function hangUpOnCaller(ctx: LiveCallContext, conversationId: ConversationId): Promise<void> {
  transitionState(ctx.state, CallStateEnum.VERDICT_WRAPUP);
  await sayGoodbye(
    ctx,
    conversationId,
    ctx.state.language === 'fr'
      ? 'Je vous avais prévenu d’apporter des preuves concrètes. La ligne est fermée.'
      : 'I warned you to bring concrete proof. This line is closed—come back when you have evidence.',
  );
}

/** Offers the scorecard by text, asking for a number when the caller has none (browser calls). */
function smsQuestion(ctx: LiveCallContext): string {
  const fr = ctx.state.language === 'fr';
  if (ctx.rawPhone) {
    return fr
      ? 'Voulez-vous recevoir votre score sur 4 dimensions par SMS ? Dites oui ou non.'
      : 'Want your 4-dimension scorecard texted to you? Say yes or no.';
  }
  return fr
    ? 'Pour recevoir votre score par SMS, dites votre numéro de portable. Sinon, dites non.'
    : 'To get your scorecard by text, say your mobile number with its country code. Otherwise, say no.';
}

function noSmsGoodbye(language: CallLanguage): string {
  return language === 'fr'
    ? 'Votre score est prêt sur le tableau de bord. À bientôt.'
    : 'Your scorecard is waiting on the live dashboard. Call back anytime.';
}

const tacConfig = TACConfig.fromEnv();
const tac = await TAC.create({ config: tacConfig });

const voiceChannel = new VoiceChannel(tac, {
  memoryMode: config.tacMode === 'memory' ? 'once' : 'never',
});

// Registered ahead of TAC's own listeners, so it still sees what the webhook stored for this call
const openCall = voiceChannel.handleWebSocketConnection.bind(voiceChannel);
voiceChannel.handleWebSocketConnection = (ws) => {
  if (config.relayDebug) logInfoFrames(ws);
  guardGreeting(ws, {
    timeoutMs: config.silenceTimeoutSeconds * 1000,
    describeCall: (callSid) => {
      const pending = pendingSetups.get(callSid);
      return { greeting: pending?.greeting ?? '', language: pending?.language ?? 'en' };
    },
    admit: (callSid, from) => {
      const identity = from || pendingSetups.get(callSid)?.from || 'client:anonymous';
      const limit = limiter.tryAcquire(callSid, callerKeyFromTwilio(identity, config.echoHashSalt).hash);
      if (!limit.ok) console.warn(`[Limits:${callSid}] refused: ${limit.reason}`);
      return limit.ok;
    },
    scheduleMaxDuration: (onExpire) => limiter.scheduleMaxDuration(onExpire),
    hangUp: (callSid, socket) => {
      console.log(`[Greeting:${callSid}] caller never spoke, hanging up`);
      void terminateCall(callSid, undefined, socket);
    },
    onClosed: (callSid, callerSpoke) => {
      limiter.release(callSid);
      if (!callerSpoke) pendingSetups.delete(callSid);
    },
  });
  openCall(ws);
};
// Inbound texts (the REMATCH coach) need Conversation Orchestrator; the outbound debrief does not
const smsChannel =
  config.smsEnabled && tac.isOrchestratorEnabled() ? new SMSChannel(tac, { memoryMode: 'always' }) : undefined;
const sendSms =
  config.smsEnabled && twilioClient ? createSmsSender(twilioClient, config.twilioPhoneNumbers) : undefined;

const finishDeps = {
  callerStore,
  sessionDocWriter,
  sendSms,
  canReplyBySms: Boolean(smsChannel),
  // The mock only knows persona lines, so it would replace the note instead of translating it
  translateToFrench: llm.name === 'mock' ? undefined : (text: string) => translateToFrench(llm, text),
  getExtras: (sessionId: string) => {
    const ctx = liveCalls.get(sessionId);
    return {
      caseStrength: ctx?.caseStrength ?? [],
      transcriptTail: ctx?.history.getTranscriptTail() ?? '',
    };
  },
  onCleanup: (sessionId: string) => {
    const ctx = liveCalls.get(sessionId);
    if (ctx) {
      clearTimeout(ctx.maxDurationTimer);
      clearTimeout(ctx.hangupTimer);
      ctx.silence.cancel();
      callSidToSessionId.delete(ctx.state.callSid);
      pairingCodeToSessionId.delete(ctx.state.pairingCode);
      pendingSetups.delete(ctx.state.callSid);
      limiter.release(ctx.state.callSid);
      liveCalls.delete(sessionId);
    }
    evaluator.clearSession(sessionId);
  },
};

voiceChannel.onInboundCallTwiml(async (req) => {
  const sessionId = randomUUID();
  const callSid = req.callSid ?? `CA-${sessionId}`;
  const from = req.from ?? 'client:anonymous';
  const language = detectInitialLanguage(req.to);
  const callerKey = callerKeyFromTwilio(from, config.echoHashSalt);
  const wsToken = mintWsToken({ callSid, sessionId }, config.wsTokenSecret);

  pendingSetups.set(callSid, {
    callSid,
    sessionId,
    from,
    to: req.to,
    language,
    rawPhone: isClientIdentity(from) ? undefined : callerKey.canonical,
    token: wsToken,
    verified: true,
  });

  const history = await callerStore.get(callerKey.hash);
  const priorWeakness = history?.sessions[0]?.weakest_objection;

  const greeting =
    language === 'fr'
      ? priorWeakness
        ? "Bon retour sur le standard IA d'EchoSpar. Toutes les voix sont IA, et nous avons gardé une note de votre dernière objection — dites 'oublie-moi' à tout moment. Prêt pour une revanche, ou un nouveau sujet ?"
        : PERSONA_SPECS.switchboard.frOpenerTemplate
      : priorWeakness
        ? "Welcome back to EchoSpar's AI Switchboard. All voices are AI, and we kept a note of your last objection—say 'forget me' anytime. Ready for a rematch, or defending something new?"
        : PERSONA_SPECS.switchboard.openerTemplate;

  const pending = pendingSetups.get(callSid);
  if (pending) pending.greeting = greeting;

  const opts = buildConversationRelayOptions(config, 'switchboard', 'pressure', greeting, language);
  return {
    ...opts,
    customParameters: {
      token: wsToken,
      sessionId,
      language,
    },
  };
});

/**
 * Authoritative ConversationRelay `setup` hook (`VoiceChannelEvents.onSetup`).
 * Captures `from` (rawPhone for PSTN SMS opt-in fallback), `to` (initial EN/FR detection),
 * and verifies the HMAC `customParameters.token` minted at TwiML time.
 */
voiceChannel.on('setup', (data: {
  callSid: string;
  from: string;
  to: string;
  customParameters?: Record<string, unknown>;
}) => {
  const rawToken =
    typeof data.customParameters?.token === 'string' ? data.customParameters.token : undefined;
  const verifiedPayload = rawToken ? verifyWsToken(rawToken, config.wsTokenSecret) : null;
  const existing = pendingSetups.get(data.callSid);
  const from = data.from || existing?.from || 'client:anonymous';
  const to = data.to || existing?.to;
  const paramLang = data.customParameters?.language === 'fr' ? 'fr' : undefined;
  const language: CallLanguage = paramLang ?? existing?.language ?? detectInitialLanguage(to);
  const isClient = isClientIdentity(from);

  pendingSetups.set(data.callSid, {
    callSid: data.callSid,
    sessionId:
      verifiedPayload?.sessionId ??
      (typeof data.customParameters?.sessionId === 'string'
        ? data.customParameters.sessionId
        : existing?.sessionId ?? randomUUID()),
    from,
    to,
    language,
    rawPhone: isClient ? undefined : callerKeyFromTwilio(from, config.echoHashSalt).canonical,
    token: rawToken,
    verified: Boolean(verifiedPayload),
  });
});

tac.onMessageReady(async (incoming) => {
  try {
    return await handleMessage(incoming);
  } finally {
    // Whatever the turn did, even fail, it is now up to the caller to speak
    const ctx = liveCalls.get(incoming.conversationId as string);
    if (ctx && !ctx.hangupTimer) ctx.silence.startWaiting(ctx.spokenMs);
  }
});

const handleMessage: Parameters<typeof tac.onMessageReady>[0] = async ({
  conversationId,
  message,
  memory,
  session,
  channel,
  abortSignal,
}) => {
  const convId = conversationId as string;

  // Handle inbound SMS rematch replies through the same Memory-aware agent
  if (channel === 'sms') {
    const systemPrompt = MemoryPromptBuilder.compose(
      'You are EchoSpar SMS Coach. Match the caller language (English or French). Keep replies under 2 concise sentences and help prepare their next rematch.',
      memory,
      session,
    );
    const ac = abortSignal ?? new AbortController().signal;
    let out = '';
    for await (const tok of llm.streamTurn({
      persona: 'switchboard',
      systemPrompt,
      history: [{ role: 'user', content: message }],
      maxSentences: 2,
      signal: ac,
    })) {
      out += tok;
    }
    return out;
  }

  let ctx = liveCalls.get(convId);
  if (!ctx) {
    const sessionCallSid = (session as unknown as { callSid?: string })?.callSid;
    const setupInfo =
      (sessionCallSid ? pendingSetups.get(sessionCallSid) : undefined) ??
      [...pendingSetups.values()].find((p) => p.sessionId === convId);

    const metadataToken = (session as unknown as { metadata?: Record<string, unknown> })?.metadata?.token;
    const tokenCandidate =
      setupInfo?.token ?? (typeof metadataToken === 'string' ? metadataToken : undefined);
    const tokenValid = Boolean(setupInfo?.verified || verifyWsToken(tokenCandidate, config.wsTokenSecret));

    if (config.validateSignature && !tokenValid) {
      console.warn(`[WS] Rejected unauthenticated conversation ${convId}`);
      if (sessionCallSid) {
        await terminateCall(sessionCallSid, convId);
      }
      return;
    }

    const callSid = setupInfo?.callSid ?? sessionCallSid ?? convId;
    const fromIdentity = setupInfo?.from ?? 'client:anonymous';
    const language: CallLanguage = setupInfo?.language ?? detectInitialLanguage(setupInfo?.to);
    const callerKey = callerKeyFromTwilio(fromIdentity, config.echoHashSalt);
    const limit = limiter.tryAcquire(callSid, callerKey.hash);
    if (!limit.ok) {
      await terminateCall(callSid, convId);
      return;
    }

    const prior = await callerStore.get(callerKey.hash);
    const state = createInitialSessionState({
      sessionId: convId,
      callSid,
      callerKey,
      language,
      priorWeakness: prior?.sessions[0]?.weakest_objection,
    });
    transitionState(state, CallStateEnum.SWITCHBOARD);
    const maxDurationTimer = limiter.scheduleMaxDuration(() => {
      void finishSession(state, 'status_callback', finishDeps);
      void terminateCall(callSid, convId);
    });
    ctx = {
      state,
      history: new InterruptHistoryTracker(),
      silence: new SilenceWatchdog(() => {
        if (!ctx) return;
        handleSilence(ctx, conversationId).catch((err) =>
          console.warn(`[Silence:${convId}] could not prompt the caller:`, err),
        );
      }, config.silenceTimeoutSeconds * 1000),
      caseStrength: [],
      maxDurationTimer,
      rawPhone: setupInfo?.rawPhone,
      warningDue: false,
      hangupDue: false,
      consentRepeated: false,
      spokenMs: 0,
      nudged: false,
      promptAt: performance.now(),
    };
    const { silence } = ctx;
    const live = ctx;
    liveCalls.set(convId, ctx);
    watchRelayFrames(voiceChannel.getWebsocket(conversationId), {
      onConfigUpdated: () => {
        state.voiceSwapAcked = true;
        console.log(`[ConversationRelay:${convId}] voice change confirmed`);
      },
      onAgentSpeaking: (on) => silence.agentSpeaking(on),
      onCallerSpeaking: (on) => silence.callerSpeaking(on),
      onPartialPrompt: () => silence.callerSpeaking(true),
      onFinalPrompt: () => {
        live.promptAt = performance.now();
      },
      onError: (description) => console.warn(`[ConversationRelay:${convId}] ${description}`),
    });
    callSidToSessionId.set(callSid, convId);
    pairingCodeToSessionId.set(state.pairingCode, convId);

    // Zero-PII write to Twilio Sync + auto-attach pointer for `/live`
    await sessionDocWriter.create(toPublicSessionDoc(state, { caseStrength: [], transcriptTail: '' }));
    await sessionDocWriter.setActivePointer({
      sessionId: state.sessionId,
      pairingCode: state.pairingCode,
      persona: state.persona,
      language: state.language,
      updatedAt: new Date().toISOString(),
    });
  }

  if (ctx.hangupTimer) return;
  ctx.silence.cancel();
  ctx.nudged = false;
  ctx.spokenMs = 0;

  if (isForgetMeRequest(message)) {
    ctx.state.forgetRequested = true;
    ctx.state.priorWeakness = undefined;
    await callerStore.forget(ctx.state.callerKey.hash);
    const reply =
      ctx.state.language === 'fr'
        ? 'C’est compris. J’ai effacé votre historique EchoSpar et je ne conserverai aucune note de cet appel.'
        : 'Understood. I have wiped your EchoSpar history and will not save notes from this call.';
    await speak(conversationId, reply);
    return;
  }

  // Stage 1 -> 2: 1-turn Switchboard routing + L1 language/voice swap
  if (ctx.state.state === CallStateEnum.SWITCHBOARD) {
    const decision = routeFromUtterance(message, ctx.state.difficulty);
    const requestedLang = detectLanguageSwitchRequest(message);
    const prevLang = ctx.state.language;
    const prevPersona = ctx.state.persona;
    const nextLang: CallLanguage = requestedLang ?? prevLang;

    ctx.state.persona = decision.persona;
    ctx.state.difficulty = decision.difficulty;
    ctx.state.topic = decision.topic;
    ctx.state.language = nextLang;
    transitionState(ctx.state, CallStateEnum.PATCHING);

    const personaName = PERSONA_SPECS[decision.persona].displayName;
    const handoffText =
      nextLang === 'fr'
        ? `Je vous transfère vers ${personaName}.`
        : `Patching you through to ${personaName}.`;

    await speak(conversationId, handoffText);

    const ws = voiceChannel.getWebsocket(conversationId);
    const swapped = sendLanguageAndVoiceSwap(
      ws,
      config,
      decision.difficulty,
      { persona: prevPersona, language: prevLang },
      { persona: decision.persona, language: nextLang },
    );
    ctx.state.voiceSwapAcked = !swapped;

    transitionState(ctx.state, CallStateEnum.SPARRING_ACTIVE);
    const openerPrompt = composePromptWithMemory({
      persona: ctx.state.persona,
      difficulty: ctx.state.difficulty,
      language: ctx.state.language,
      topic: ctx.state.topic,
      priorWeakness: ctx.state.priorWeakness,
      memory,
      session,
    });

    ctx.history.beginUserTurn(message);
    const openerText = await voiceChannel.sendStreamingResponse(
      conversationId,
      streamReply({
        persona: ctx.state.persona,
        systemPrompt: openerPrompt,
        history: ctx.history.getHistory(),
        maxSentences: PERSONA_SPECS[ctx.state.persona].maxSpokenSentences,
        signal: abortSignal ?? new AbortController().signal,
      }),
      abortSignal !== undefined ? { signal: abortSignal } : undefined,
    );
    ctx.spokenMs = abortSignal?.aborted ? 0 : ctx.spokenMs + estimateSpeechMs(openerText);
    ctx.history.commitAssistantTurn(openerText, Boolean(abortSignal?.aborted));
    await sessionDocWriter.patch(
      convId,
      toPublicSessionDoc(ctx.state, {
        caseStrength: ctx.caseStrength,
        transcriptTail: ctx.history.getTranscriptTail(),
      }),
    );
    await sessionDocWriter.setActivePointer({
      sessionId: ctx.state.sessionId,
      pairingCode: ctx.state.pairingCode,
      persona: ctx.state.persona,
      language: ctx.state.language,
      updatedAt: new Date().toISOString(),
    });
    return;
  }

  // Stage 4: Verdict wrap-up SMS opt-in capture (EN + FR)
  if (ctx.state.state === CallStateEnum.VERDICT_WRAPUP) {
    if (!sendSms) {
      await sayGoodbye(ctx, conversationId, noSmsGoodbye(ctx.state.language));
      return;
    }
    const consent = parseSmsConsent(message, ctx.rawPhone, ctx.state.language);
    // A bare "yes" without a number to text cannot be honoured: ask for the number instead
    if (consent.decided && (!consent.granted || consent.number)) {
      ctx.state.smsConsent = {
        granted: consent.granted,
        number: consent.number,
        grantedAt: new Date().toISOString(),
        consentText: message.slice(0, 200),
      };
      const reply =
        ctx.state.language === 'fr'
          ? consent.granted
            ? 'Votre fiche de score EchoSpar arrive par SMS. Rappelez quand vous voulez pour votre revanche.'
            : `Aucun SMS envoyé. ${noSmsGoodbye('fr')}`
          : consent.granted
            ? 'Your EchoSpar scorecard is on its way by text. Call back anytime for your rematch.'
            : `No text sent. ${noSmsGoodbye('en')}`;
      await sayGoodbye(ctx, conversationId, reply);
    } else if (ctx.consentRepeated) {
      await sayGoodbye(
        ctx,
        conversationId,
        `${ctx.state.language === 'fr' ? 'Je n’envoie rien.' : 'I will not send anything.'} ${noSmsGoodbye(ctx.state.language)}`,
      );
    } else {
      ctx.consentRepeated = true;
      await speak(conversationId, smsQuestion(ctx));
    }
    return;
  }

  // Optional mid-call EN <-> FR language switch during SPARRING_ACTIVE
  const requestedLang = detectLanguageSwitchRequest(message);
  if (requestedLang && requestedLang !== ctx.state.language) {
    const prevLang = ctx.state.language;
    ctx.state.language = requestedLang;
    const ws = voiceChannel.getWebsocket(conversationId);
    sendLanguageAndVoiceSwap(
      ws,
      config,
      ctx.state.difficulty,
      { persona: ctx.state.persona, language: prevLang },
      { persona: ctx.state.persona, language: requestedLang },
    );
    await sessionDocWriter.setActivePointer({
      sessionId: ctx.state.sessionId,
      pairingCode: ctx.state.pairingCode,
      persona: ctx.state.persona,
      language: ctx.state.language,
      updatedAt: new Date().toISOString(),
    });
  }

  // The evaluator may have ruled on the previous turn after its reply was sent
  if (ctx.hangupDue) {
    await hangUpOnCaller(ctx, conversationId);
    return;
  }

  // Stage 3: Active sparring turn
  ctx.state.turnIndex += 1;
  ctx.history.beginUserTurn(message);

  const systemPrompt = composePromptWithMemory({
    persona: ctx.state.persona,
    difficulty: ctx.state.difficulty,
    language: ctx.state.language,
    topic: ctx.state.topic,
    priorWeakness: ctx.state.priorWeakness,
    memory,
    session,
  });

  if (ctx.warningDue) await warnCaller(ctx, conversationId);

  // Fire-and-forget Shadow Evaluator (cap=1 per session, never blocks voice)
  evaluator.enqueue(
    convId,
    {
      persona: ctx.state.persona,
      transcript: ctx.history.getHistory(),
      lastCallerTurn: message,
      turnIndex: ctx.state.turnIndex,
      priorWeaknesses: ctx.state.priorWeakness ? [ctx.state.priorWeakness] : [],
    },
    async ({ evalResult, degraded }) => {
      if (!ctx) return;
      if (degraded) {
        ctx.state.evalDegraded = true;
      } else {
        const outcome = applyEvalToState(ctx.state, evalResult);
        const prev = ctx.caseStrength[ctx.caseStrength.length - 1]?.smoothed;
        const smoothed = smoothCaseStrength(evalResult.case_strength, prev);
        ctx.caseStrength.push({
          turnIndex: evalResult.turn_index,
          raw: evalResult.case_strength,
          smoothed,
          at: new Date().toISOString(),
        });
        if (outcome.issueRuthlessWarning) ctx.warningDue = true;
        if (outcome.triggerRuthlessHangup) ctx.hangupDue = true;
      }
      await sessionDocWriter.patch(
        convId,
        toPublicSessionDoc(ctx.state, {
          caseStrength: ctx.caseStrength,
          transcriptTail: ctx.history.getTranscriptTail(),
        }),
      );
    },
  );

  const signal = abortSignal ?? new AbortController().signal;
  const { promptAt } = ctx;
  try {
    const fullResponse = await voiceChannel.sendStreamingResponse(
      conversationId,
      onFirstToken(
        streamReply({
          persona: ctx.state.persona,
          systemPrompt,
          history: ctx.history.getHistory(),
          maxSentences: PERSONA_SPECS[ctx.state.persona].maxSpokenSentences,
          signal,
        }),
        () => {
          const ms = performance.now() - promptAt;
          latency.record(ms);
          console.log(`[Latency:${convId}] first token after ${Math.round(ms)} ms`);
        },
      ),
      abortSignal !== undefined ? { signal: abortSignal } : undefined,
    );
    ctx.spokenMs = signal.aborted ? 0 : ctx.spokenMs + estimateSpeechMs(fullResponse);
    ctx.history.commitAssistantTurn(fullResponse, signal.aborted);
  } catch (err) {
    if (signal.aborted) return;
    throw err;
  }

  // After a barge-in the caller is talking: leave the ruling for their next turn
  if (!signal.aborted) {
    if (ctx.hangupDue) {
      await hangUpOnCaller(ctx, conversationId);
      return;
    }
    if (ctx.warningDue) await warnCaller(ctx, conversationId);
  }

  const maxTurns = DIFFICULTY_CONFIG[ctx.state.difficulty].maxTurns;
  if (ctx.state.turnIndex >= maxTurns || isEndRequest(message)) {
    transitionState(ctx.state, CallStateEnum.VERDICT_WRAPUP);
    // After a barge-in the question would be talked over; the caller's next turn prompts it
    if (!signal.aborted) {
      const timeUp = ctx.state.language === 'fr' ? 'Le temps est écoulé.' : 'Time is up.';
      if (!sendSms) {
        await sayGoodbye(ctx, conversationId, `${timeUp} ${noSmsGoodbye(ctx.state.language)}`);
        return;
      }
      await speak(conversationId, `${timeUp} ${smsQuestion(ctx)}`);
    }
  }
};

tac.onInterrupt(({ conversationId, utteranceUntilInterrupt }) => {
  const ctx = liveCalls.get(conversationId as string);
  if (!ctx) return;
  ctx.history.handleInterrupt(utteranceUntilInterrupt);
});

voiceChannel.onCallEnded(async (session) => {
  const ctx = liveCalls.get(session.conversationId as string);
  if (!ctx) return;
  await finishSession(ctx.state, 'ws_close', finishDeps);
});

// Construct Fastify explicitly and pass it via TACServer's public `fastifyInstance` option
const app = Fastify({
  loggerInstance: createLogger(),
  trustProxy: true,
});

app.get('/health', async () => ({
  ok: true,
  tacMode: config.tacMode,
  llmProvider: llm.name,
  ttsProvider: config.ttsProvider,
  activeCalls: limiter.activeCount(),
  latency: latency.summary(),
  syncEnabled: useSync,
  smsEnabled: config.smsEnabled,
}));

app.get('/api/active-session', async (req) => {
  const query = (req.query ?? {}) as { code?: string };
  if (query.code) {
    const match = pairingCodeToSessionId.get(query.code.trim());
    if (match) return { mode: 'live', sessionId: match };
    return { mode: 'not_found' };
  }
  const pointer = await sessionDocWriter.getActivePointer();
  if (pointer) {
    return { mode: 'live', ...pointer };
  }
  return { mode: 'fixture', sessionId: 'demo-session' };
});

app.post('/status-callback', async (req, reply) => {
  const body = (req.body ?? {}) as Record<string, string | string[] | undefined>;
  if (config.validateSignature) {
    const signature = typeof req.headers['x-twilio-signature'] === 'string'
      ? req.headers['x-twilio-signature']
      : undefined;
    const url = resolveWebhookUrl(config.twilioVoicePublicDomain, '/status-callback');
    if (!verifyTwilioWebhookSignature({ authToken: config.twilioAuthToken, signature, url, body })) {
      return reply.code(403).send({ error: 'invalid_twilio_signature' });
    }
  }
  const callSid = typeof body.CallSid === 'string' ? body.CallSid : undefined;
  const callStatus = typeof body.CallStatus === 'string' ? body.CallStatus : undefined;
  if (callSid && callStatus === 'completed') {
    const sessionId = callSidToSessionId.get(callSid);
    const ctx = sessionId ? liveCalls.get(sessionId) : undefined;
    if (ctx) {
      await finishSession(ctx.state, 'status_callback', finishDeps);
    }
  }
  return { ok: true };
});

/**
 * Single authority for Sync Access Tokens (15-min TTL, opaque `session:{id}` docKey).
 * Note: Twilio Sync `SyncGrant` scopes to the Sync Service (not an individual Document key).
 * All Sync Docs are sanitized through `toPublicSessionDoc` so zero PII is ever stored.
 */
app.get('/api/sync-token', async (req) => {
  const query = (req.query ?? {}) as { sessionId?: string };
  const sessionId = query.sessionId;
  if (!sessionId || !config.twilioAccountSid || !config.twilioApiKey || !config.twilioApiSecret || !config.twilioSyncServiceSid) {
    return { mode: 'fixture' };
  }
  const AccessToken = Twilio.jwt.AccessToken;
  const SyncGrant = AccessToken.SyncGrant;
  const token = new AccessToken(
    config.twilioAccountSid,
    config.twilioApiKey,
    config.twilioApiSecret,
    { identity: `viewer-${sessionId}`, ttl: 900 },
  );
  token.addGrant(new SyncGrant({ serviceSid: config.twilioSyncServiceSid }));
  return {
    mode: 'sync',
    token: token.toJwt(),
    docKey: syncSessionDocKey(sessionId),
  };
});

/**
 * Single authority for browser Voice JS SDK Access Tokens (15-min TTL).
 */
app.get('/api/voice-token', async (req) => {
  const query = (req.query ?? {}) as { identity?: string };
  const rawIdentity = query.identity?.trim() || `echospar-${randomUUID().slice(0, 8)}`;
  const identity = rawIdentity.startsWith('client:') ? rawIdentity.slice(7) : rawIdentity;
  if (!config.twilioAccountSid || !config.twilioApiKey || !config.twilioApiSecret || !config.twilioTwimlAppSid) {
    return {
      mode: 'unconfigured',
      reason: 'TWILIO_TWIML_APP_SID or API keys missing — run [SPIKE-3] to enable browser calling.',
    };
  }
  const AccessToken = Twilio.jwt.AccessToken;
  const VoiceGrant = AccessToken.VoiceGrant;
  const token = new AccessToken(
    config.twilioAccountSid,
    config.twilioApiKey,
    config.twilioApiSecret,
    { identity, ttl: 900 },
  );
  token.addGrant(
    new VoiceGrant({
      outgoingApplicationSid: config.twilioTwimlAppSid,
      incomingAllow: false,
    }),
  );
  return {
    mode: 'voice',
    identity: `client:${identity}`,
    token: token.toJwt(),
  };
});

/**
 * TwiML App webhook target for browser Voice JS SDK calls ([SPIKE-3]).
 * Set VOICE_SDK_DIAL_FALLBACK=1 to bridge via `<Dial>` into the inbound PSTN number
 * if WebRTC legs do not attach directly to ConversationRelay.
 */
app.post('/twiml/voice-sdk', async (req, reply) => {
  const body = (req.body ?? {}) as Record<string, string | string[] | undefined>;
  if (config.validateSignature) {
    const signature = typeof req.headers['x-twilio-signature'] === 'string'
      ? req.headers['x-twilio-signature']
      : undefined;
    const url = resolveWebhookUrl(config.twilioVoicePublicDomain, '/twiml/voice-sdk');
    if (!verifyTwilioWebhookSignature({ authToken: config.twilioAuthToken, signature, url, body })) {
      return reply.code(403).type('text/plain').send('Invalid Twilio signature');
    }
  }
  const targetNumber = config.twilioPhoneNumbers[0];
  if (process.env.VOICE_SDK_DIAL_FALLBACK === '1' && targetNumber) {
    const twiml = new Twilio.twiml.VoiceResponse();
    twiml.dial({ callerId: targetNumber }).number(targetNumber);
    return reply.type('text/xml').send(twiml.toString());
  }
  const twiml = new Twilio.twiml.VoiceResponse();
  twiml.redirect(resolveWebhookUrl(config.twilioVoicePublicDomain, '/twiml'));
  return reply.type('text/xml').send(twiml.toString());
});

const server = new TACServer(tac, {
  // Keeps TAC's PII-masking `createLogger()` while aligning Pino's `msgPrefix` type generic
  fastifyInstance: app as never,
  host: config.host,
  port: config.port,
  voiceChannel,
  ...(smsChannel ? { messagingChannels: [smsChannel] } : {}),
});

await server.start();
console.log(
  `EchoSpar server listening (TAC 2.8.0 mode=${config.tacMode}, llm=${llm.name}, tts=${config.ttsProvider}, sync=${useSync}, sms=${config.smsEnabled})`,
);
