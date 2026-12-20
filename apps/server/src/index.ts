import { randomUUID } from 'node:crypto';
import Twilio from 'twilio';
import {
  MemoryPromptBuilder,
  SMSChannel,
  TAC,
  TACConfig,
  TACServer,
  VoiceChannel,
} from 'twilio-agent-connect';
import {
  CallStateEnum,
  DIFFICULTY_CONFIG,
  PERSONA_SPECS,
  createInitialSessionState,
  smoothCaseStrength,
  syncSessionDocKey,
  type CaseStrengthPoint,
  type SessionState,
} from '@echospar/shared';
import { loadServerConfig } from './config';
import { createLLMProvider } from './ai/llm/index';
import { ShadowEvaluatorWorker } from './ai/evaluator';
import { composePromptWithMemory } from './ai/memory';
import { callerKeyFromTwilio } from './security/hash';
import { mintWsToken, verifyWsToken } from './security/wsToken';
import { CallLimiter } from './security/limits';
import { buildConversationRelayOptions } from './voice/twiml';
import { VoiceSwapBuffer, sendVoiceConfigSwap } from './voice/cr-config';
import { InterruptHistoryTracker } from './voice/interrupt';
import { SilenceWatchdog } from './voice/silence';
import {
  applyEvalToState,
  isEndRequest,
  isForgetMeRequest,
  parseSmsConsent,
  routeFromUtterance,
  transitionState,
} from './state/machine';
import { finishSession } from './state/finish';
import { InMemoryCallerStore, TwilioSyncCallerStore, type CallerStore } from './store/callerStore';
import { NoopSessionDocWriter, TwilioSyncSessionDocWriter, type SessionDocWriter } from './store/sessionDoc';

interface LiveCallContext {
  state: SessionState;
  history: InterruptHistoryTracker;
  silence: SilenceWatchdog;
  caseStrength: CaseStrengthPoint[];
  maxDurationTimer: NodeJS.Timeout;
  rawPhone?: string;
}

const config = loadServerConfig();
const llm = createLLMProvider(config);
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

const tacConfig = TACConfig.fromEnv();
const tac = await TAC.create({ config: tacConfig });

const voiceChannel = new VoiceChannel(tac, {
  memoryMode: config.tacMode === 'memory' ? 'once' : 'never',
});
const smsChannel = config.smsEnabled ? new SMSChannel(tac, { memoryMode: 'always' }) : undefined;

const finishDeps = {
  callerStore,
  sessionDocWriter,
  sendSms: smsChannel
    ? async (to: string, body: string) => {
        await smsChannel.initiateOutboundConversation({ to, message: body });
      }
    : undefined,
  onCleanup: (sessionId: string) => {
    const ctx = liveCalls.get(sessionId);
    if (ctx) {
      clearTimeout(ctx.maxDurationTimer);
      ctx.silence.cancel();
      callSidToSessionId.delete(ctx.state.callSid);
      limiter.release(ctx.state.callSid);
      liveCalls.delete(sessionId);
    }
    evaluator.clearSession(sessionId);
  },
};

voiceChannel.onInboundCallTwiml(async (req) => {
  const sessionId = randomUUID();
  const callSid = req.callSid ?? `CA-${sessionId}`;
  const callerKey = callerKeyFromTwilio(req.from, config.echoHashSalt);
  const wsToken = mintWsToken({ callSid, sessionId }, config.wsTokenSecret);

  const history = await callerStore.get(callerKey.hash);
  const priorWeakness = history?.sessions[0]?.weakest_objection;
  const greeting = priorWeakness
    ? "Welcome back to EchoSpar's AI Switchboard. All voices are AI, and we kept a note of your last objection—say 'forget me' anytime. Ready for a rematch, or defending something new?"
    : PERSONA_SPECS.switchboard.openerTemplate;

  const opts = buildConversationRelayOptions(config, 'switchboard', 'pressure', greeting);
  return {
    ...opts,
    customParameters: {
      token: wsToken,
      sessionId,
    },
  };
});

tac.onMessageReady(async ({ conversationId, message, memory, session, channel, abortSignal }) => {
  const convId = conversationId as string;

  // Handle inbound SMS rematch replies through the same Memory-aware agent
  if (channel === 'sms') {
    const systemPrompt = MemoryPromptBuilder.compose(
      'You are EchoSpar SMS Coach. Keep replies under 2 concise sentences. Help the caller prepare their next rematch.',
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
    const params = (session as unknown as { metadata?: Record<string, string> })?.metadata;
    const verified = params?.token ? verifyWsToken(params.token, config.wsTokenSecret) : null;
    if (config.validateSignature && !verified) {
      console.warn(`[WS] Rejected unauthenticated conversation ${convId}`);
      return;
    }
    const callSid = verified?.callSid ?? convId;
    const callerKey = callerKeyFromTwilio(undefined, config.echoHashSalt);
    const limit = limiter.tryAcquire(callSid, callerKey.hash);
    if (!limit.ok) {
      return;
    }
    const prior = await callerStore.get(callerKey.hash);
    const state = createInitialSessionState({
      sessionId: convId,
      callSid,
      callerKey,
      priorWeakness: prior?.sessions[0]?.weakest_objection,
    });
    transitionState(state, CallStateEnum.SWITCHBOARD);
    const maxDurationTimer = limiter.scheduleMaxDuration(() => {
      void finishSession(state, 'status_callback', finishDeps);
    });
    ctx = {
      state,
      history: new InterruptHistoryTracker(),
      silence: new SilenceWatchdog(() => {
        console.log(`[Silence:${convId}] caller silent >8s`);
      }, 8000),
      caseStrength: [],
      maxDurationTimer,
    };
    liveCalls.set(convId, ctx);
    callSidToSessionId.set(callSid, convId);
    await sessionDocWriter.create({ ...state, caseStrength: [], transcriptTail: '' });
  }

  ctx.silence.cancel();

  if (isForgetMeRequest(message)) {
    ctx.state.forgetRequested = true;
    await callerStore.forget(ctx.state.callerKey.hash);
    await voiceChannel.sendStreamingResponse(
      conversationId,
      (async function* () {
        yield 'Understood. I have wiped your EchoSpar history and will not save notes from this call.';
      })(),
      abortSignal !== undefined ? { signal: abortSignal } : undefined,
    );
    return;
  }

  // Stage 1 -> 2: 1-turn Switchboard routing + L1 voice swap
  if (ctx.state.state === CallStateEnum.SWITCHBOARD) {
    const decision = routeFromUtterance(message, ctx.state.difficulty);
    ctx.state.persona = decision.persona;
    ctx.state.difficulty = decision.difficulty;
    ctx.state.topic = decision.topic;
    transitionState(ctx.state, CallStateEnum.PATCHING);

    const handoffText = `Patching you through to ${PERSONA_SPECS[decision.persona].displayName}.`;
    await voiceChannel.sendStreamingResponse(
      conversationId,
      (async function* () {
        yield handoffText;
      })(),
      abortSignal !== undefined ? { signal: abortSignal } : undefined,
    );

    const ws = voiceChannel.getWebsocket(conversationId);
    const swapped = sendVoiceConfigSwap(ws, config, decision.persona, decision.difficulty);
    ctx.state.voiceSwapAcked = !swapped;

    transitionState(ctx.state, CallStateEnum.SPARRING_ACTIVE);
    const openerPrompt = composePromptWithMemory({
      persona: ctx.state.persona,
      difficulty: ctx.state.difficulty,
      topic: ctx.state.topic,
      priorWeakness: ctx.state.priorWeakness,
      memory,
      session,
    });

    const swapBuffer = new VoiceSwapBuffer((chunks) => {
      void voiceChannel.sendStreamingResponse(
        conversationId,
        (async function* () {
          for (const c of chunks) yield c;
        })(),
        abortSignal !== undefined ? { signal: abortSignal } : undefined,
      );
    }, 400);
    swapBuffer.start();

    ctx.history.beginUserTurn(message);
    let openerText = '';
    for await (const token of llm.streamTurn({
      persona: ctx.state.persona,
      systemPrompt: openerPrompt,
      history: ctx.history.getHistory(),
      maxSentences: PERSONA_SPECS[ctx.state.persona].maxSpokenSentences,
      signal: abortSignal ?? new AbortController().signal,
    })) {
      openerText += token;
      swapBuffer.push(token);
    }
    ctx.history.commitAssistantTurn(openerText, Boolean(abortSignal?.aborted));
    await sessionDocWriter.patch(convId, {
      ...ctx.state,
      transcriptTail: ctx.history.getTranscriptTail(),
    });
    ctx.silence.arm();
    return;
  }

  // Stage 4: Verdict wrap-up SMS opt-in capture
  if (ctx.state.state === CallStateEnum.VERDICT_WRAPUP) {
    const consent = parseSmsConsent(message, ctx.rawPhone);
    if (consent.decided) {
      ctx.state.smsConsent = {
        granted: consent.granted,
        number: consent.number,
        grantedAt: new Date().toISOString(),
        consentText: message.slice(0, 200),
      };
      await voiceChannel.sendStreamingResponse(
        conversationId,
        (async function* () {
          yield consent.granted
            ? 'Your EchoSpar scorecard is on its way by text. Call back anytime for your rematch.'
            : 'No text sent. Your scorecard is waiting on the live dashboard. Call back anytime.';
        })(),
        abortSignal !== undefined ? { signal: abortSignal } : undefined,
      );
      await finishSession(ctx.state, 'verdict', finishDeps);
    }
    return;
  }

  // Stage 3: Active sparring turn
  ctx.state.turnIndex += 1;
  ctx.history.beginUserTurn(message);

  const systemPrompt = composePromptWithMemory({
    persona: ctx.state.persona,
    difficulty: ctx.state.difficulty,
    topic: ctx.state.topic,
    priorWeakness: ctx.state.priorWeakness,
    memory,
    session,
  });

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
        if (outcome.triggerRuthlessHangup) {
          transitionState(ctx.state, CallStateEnum.VERDICT_WRAPUP);
        }
      }
      await sessionDocWriter.patch(convId, {
        ...ctx.state,
        caseStrength: ctx.caseStrength,
        transcriptTail: ctx.history.getTranscriptTail(),
      });
    },
  );

  const signal = abortSignal ?? new AbortController().signal;
  try {
    const fullResponse = await voiceChannel.sendStreamingResponse(
      conversationId,
      llm.streamTurn({
        persona: ctx.state.persona,
        systemPrompt,
        history: ctx.history.getHistory(),
        maxSentences: PERSONA_SPECS[ctx.state.persona].maxSpokenSentences,
        signal,
      }),
      abortSignal !== undefined ? { signal: abortSignal } : undefined,
    );
    ctx.history.commitAssistantTurn(fullResponse, signal.aborted);
  } catch (err) {
    if (signal.aborted) return;
    throw err;
  }

  const maxTurns = DIFFICULTY_CONFIG[ctx.state.difficulty].maxTurns;
  if (ctx.state.turnIndex >= maxTurns || isEndRequest(message)) {
    transitionState(ctx.state, CallStateEnum.VERDICT_WRAPUP);
    await voiceChannel.sendStreamingResponse(
      conversationId,
      (async function* () {
        yield 'Time is up. Want your 4-dimension scorecard texted to you? Say yes or no.';
      })(),
      abortSignal !== undefined ? { signal: abortSignal } : undefined,
    );
  }
  ctx.silence.arm();
});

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

const server = new TACServer(tac, {
  voiceChannel,
  ...(smsChannel ? { messagingChannels: [smsChannel] } : {}),
});

// Expose custom health, status-callback, and single-key Sync token routes if Fastify instance is available
const fastifyLike = (server as unknown as { fastify?: { get: Function; post: Function } }).fastify;
if (fastifyLike) {
  fastifyLike.get('/health', async () => ({
    ok: true,
    tacMode: config.tacMode,
    llmProvider: llm.name,
    activeCalls: limiter.activeCount(),
    syncEnabled: useSync,
    smsEnabled: config.smsEnabled,
  }));

  fastifyLike.post('/status-callback', async (req: { body?: { CallSid?: string; CallStatus?: string } }) => {
    const callSid = req.body?.CallSid;
    const callStatus = req.body?.CallStatus;
    if (callSid && callStatus === 'completed') {
      const sessionId = callSidToSessionId.get(callSid);
      const ctx = sessionId ? liveCalls.get(sessionId) : undefined;
      if (ctx) {
        await finishSession(ctx.state, 'status_callback', finishDeps);
      }
    }
    return { ok: true };
  });

  fastifyLike.get('/api/sync-token', async (req: { query?: { sessionId?: string } }) => {
    const sessionId = req.query?.sessionId;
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
}

await server.start();
console.log(
  `EchoSpar server listening (TAC 2.8.0 mode=${config.tacMode}, llm=${llm.name}, sync=${useSync}, sms=${config.smsEnabled})`,
);
