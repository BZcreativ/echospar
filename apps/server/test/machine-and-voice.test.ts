import { describe, expect, it, vi } from 'vitest';
import Twilio from 'twilio';
import { createInitialSessionState, type TurnEval } from '@echospar/shared';
import { InterruptHistoryTracker } from '../src/voice/interrupt';
import { buildConversationRelayOptions, detectInitialLanguage } from '../src/voice/twiml';
import { buildLanguageSwitchMessage, buildVoiceConfigMessage } from '../src/voice/cr-config';
import { mintWsToken, verifyWsToken } from '../src/security/wsToken';
import { callerKeyFromTwilio, hashCallerIdentity } from '../src/security/hash';
import { verifyTwilioWebhookSignature } from '../src/security/signature';
import {
  applyEvalToState,
  detectLanguageSwitchRequest,
  isForgetMeRequest,
  parseSmsConsent,
  routeFromUtterance,
} from '../src/state/machine';
import { formatSmsDebrief } from '../src/messaging/debrief';
import { finishSession } from '../src/state/finish';
import { InMemoryCallerStore } from '../src/store/callerStore';
import { NoopSessionDocWriter } from '../src/store/sessionDoc';
import { ShadowEvaluatorWorker } from '../src/ai/evaluator';
import { loadServerConfig } from '../src/config';

describe('EchoSpar server core invariants', () => {
  it('routes 1-turn Switchboard utterances cleanly and defaults difficulty to pressure', () => {
    expect(routeFromUtterance('I want to defend my quantum thesis')).toMatchObject({
      persona: 'curie',
      difficulty: 'pressure',
    });
    expect(routeFromUtterance('Pitching my B2B SaaS startup on ruthless mode')).toMatchObject({
      persona: 'investor',
      difficulty: 'ruthless',
    });
    expect(routeFromUtterance('Practice debate on ethics and free will')).toMatchObject({
      persona: 'socrates',
      difficulty: 'practice',
    });
  });

  it('implements race-free replyIndex barge-in history trimming', () => {
    const tracker = new InterruptHistoryTracker();
    tracker.beginUserTurn('Here is my pitch.');
    tracker.handleInterrupt('Enough about your vision');
    // Normal stream completion after interrupt MUST NOT append stale fullResponse
    expect(tracker.commitAssistantTurn('Enough about your vision. Why should I invest?', false)).toBe(false);
    expect(tracker.getHistory()).toEqual([
      { role: 'user', content: 'Here is my pitch.', status: 'completed' },
      { role: 'assistant', content: 'Enough about your vision', status: 'incomplete' },
    ]);

    // Empty/undefined utteranceUntilInterrupt trims only and pushes nothing
    tracker.beginUserTurn('Wait let me explain.');
    tracker.handleInterrupt('   ');
    expect(tracker.getHistory()).toHaveLength(3);
  });

  it('never includes conversationConfiguration in mid-call config frames', () => {
    const cfg = loadServerConfig();
    const msg = buildVoiceConfigMessage(cfg, 'curie', 'pressure');
    expect(msg.type).toBe('config');
    expect(msg.language.code).toBe('current');
    expect(Object.keys(msg)).not.toContain('conversationConfiguration');
  });

  it('trims a reply the caller cut off after its tokens had all been sent', () => {
    const tracker = new InterruptHistoryTracker();
    tracker.beginUserTurn('Here is my pitch.');
    expect(tracker.commitAssistantTurn('Enough about your vision. Why should I invest?', false)).toBe(true);
    tracker.handleInterrupt('Enough about your vision.');
    expect(tracker.getHistory()).toEqual([
      { role: 'user', content: 'Here is my pitch.', status: 'completed' },
      { role: 'assistant', content: 'Enough about your vision.', status: 'incomplete' },
    ]);
  });

  it('signs and verifies HMAC WebSocket tokens and rejects tampering', () => {
    const token = mintWsToken({ callSid: 'CA123', sessionId: 'S1' }, 'super-secret');
    expect(verifyWsToken(token, 'super-secret')).toMatchObject({ callSid: 'CA123', sessionId: 'S1' });
    expect(verifyWsToken(token, 'wrong-secret')).toBeNull();
    expect(verifyWsToken(`${token}x`, 'super-secret')).toBeNull();
  });

  it('enforces 3-way idempotent finishSession (never double-sends SMS)', async () => {
    const callerKey = callerKeyFromTwilio('+447700900123', 'salt');
    const state = createInitialSessionState({ sessionId: 'S1', callSid: 'CA1', callerKey });
    state.smsConsent = { granted: true, number: '+447700900123' };

    const sendSms = vi.fn(async () => {});
    const deps = {
      callerStore: new InMemoryCallerStore(),
      sessionDocWriter: new NoopSessionDocWriter(),
      sendSms,
    };

    const [r1, r2, r3] = await Promise.all([
      finishSession(state, 'verdict', deps),
      finishSession(state, 'ws_close', deps),
      finishSession(state, 'status_callback', deps),
    ]);

    const winners = [r1, r2, r3].filter((r) => !r.alreadyFinished);
    expect(winners).toHaveLength(1);
    expect(sendSms).toHaveBeenCalledTimes(1);
    const saved = await deps.callerStore.get(callerKey.hash);
    expect(saved?.sessions).toHaveLength(1);
  });

  it('enforces deterministic Ruthless warning rule (never before turn 3, at most once)', () => {
    const callerKey = callerKeyFromTwilio('client:web-123', 'salt');
    const state = createInitialSessionState({
      sessionId: 'S2',
      callSid: 'CA2',
      callerKey,
      difficulty: 'ruthless',
    });

    const mkEval = (turn: number, warningFlag: boolean, low = false): TurnEval => ({
      turn_index: turn,
      scores: {
        clarity: 50,
        evidence: low ? 30 : 60,
        logic: 50,
        resilience: low ? 30 : 60,
      },
      case_strength: 45,
      weakest_objection: 'Evaded question.',
      evidence_quote: '...',
      warning_flag: warningFlag,
    });

    expect(applyEvalToState(state, mkEval(2, true))).toEqual({
      issueRuthlessWarning: false,
      triggerRuthlessHangup: false,
    });
    expect(applyEvalToState(state, mkEval(3, true))).toEqual({
      issueRuthlessWarning: true,
      triggerRuthlessHangup: false,
    });
    expect(applyEvalToState(state, mkEval(4, true))).toEqual({
      issueRuthlessWarning: false,
      triggerRuthlessHangup: true,
    });
  });

  it('degrades gracefully when Shadow Evaluator emits malformed output', async () => {
    const worker = new ShadowEvaluatorWorker({
      name: 'broken',
      async *streamTurn() {},
      async evaluate() {
        return { invalid: true } as unknown as TurnEval;
      },
    });

    const seen: Array<{ degraded: boolean; turn: number }> = [];
    worker.enqueue(
      'S3',
      { persona: 'investor', transcript: [], lastCallerTurn: 'big vision', turnIndex: 1, priorWeaknesses: [] },
      (out) => {
        seen.push({ degraded: out.degraded, turn: out.evalResult.turn_index });
      },
    );
    await worker.waitForIdle('S3');
    expect(seen).toEqual([{ degraded: true, turn: 1 }]);
  });

  it('uses keyed HMAC-SHA256 for caller hashing (resistant to bare phone reversal)', () => {
    const k1 = callerKeyFromTwilio('0044 7700 900123', 'secret-a');
    const k2 = callerKeyFromTwilio('+447700900123', 'secret-a');
    const k3 = callerKeyFromTwilio('+447700900123', 'secret-b');
    expect(k1.hash).toBe(k2.hash);
    expect(k1.hash).not.toBe(k3.hash);
    expect(k1.hash).toBe(hashCallerIdentity('+447700900123', 'secret-a'));
  });

  it('validates X-Twilio-Signature on webhooks and rejects forged requests', () => {
    const authToken = 'test_auth_token_123';
    const url = 'https://echospar.fly.dev/status-callback';
    const body = { CallSid: 'CA12345', CallStatus: 'completed' };
    const validSig = Twilio.getExpectedTwilioSignature(authToken, url, body);
    expect(verifyTwilioWebhookSignature({ authToken, signature: validSig, url, body })).toBe(true);
    expect(verifyTwilioWebhookSignature({ authToken, signature: 'forged-sig', url, body })).toBe(false);
    expect(verifyTwilioWebhookSignature({ authToken, signature: undefined, url, body })).toBe(false);
  });

  it('builds TAC-compliant ConversationRelay options reconciled with <=1.2s target', () => {
    const cfg = loadServerConfig();
    const opts = buildConversationRelayOptions(cfg, 'switchboard', 'pressure');
    expect(opts.ttsProvider).toBe('Google');
    expect(opts.speechTimeout).toBe(700);
    expect(opts.events).toBe('speaker-events config-updated');
    expect(Object.keys(opts)).not.toContain('turnDetection');
  });

  it('supports EN/FR bilingual detection, switching, routing, and SMS debrief', () => {
    expect(detectInitialLanguage('+33612345678')).toBe('fr');
    expect(detectInitialLanguage('0033142685300')).toBe('fr');
    expect(detectInitialLanguage('+447700900123')).toBe('en');

    expect(detectLanguageSwitchRequest('On peut passer en français ?')).toBe('fr');
    expect(detectLanguageSwitchRequest('Please switch to English')).toBe('en');
    expect(isForgetMeRequest('oublie-moi s’il te plaît')).toBe(true);
    expect(parseSmsConsent('oui envoie', '+33612345678')).toMatchObject({
      decided: true,
      granted: true,
      number: '+33612345678',
    });
    expect(routeFromUtterance('Je veux défendre ma thèse de physique impitoyable')).toMatchObject({
      persona: 'curie',
      difficulty: 'ruthless',
    });

    const langMsg = buildLanguageSwitchMessage('fr', 'curie');
    expect(langMsg).toEqual({
      type: 'language',
      transcriptionLanguage: 'fr-FR',
      ttsLanguage: 'fr-FR',
    });

    const debriefFr = formatSmsDebrief(
      {
        sessionId: 'S-FR',
        persona: 'curie',
        difficulty: 'pressure',
        endedAt: new Date().toISOString(),
        verdict: 'convincing',
        scores: { clarity: 82, evidence: 79, logic: 81, resilience: 76 },
        caseStrength: 80,
        weakest_objection: 'Préciser les conditions limites.',
      },
      'fr',
    );
    expect(debriefFr).toContain('Débrief EchoSpar');
    expect(debriefFr).toContain('Convaincant');
  });
});
