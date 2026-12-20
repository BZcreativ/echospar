import type { WebSocket } from 'ws';
import {
  DIFFICULTY_CONFIG,
  PERSONA_SPECS,
  type CallLanguage,
  type Difficulty,
  type PersonaId,
} from '@echospar/shared';
import type { ServerConfig } from '../config';
import { resolveVoiceForLanguage } from './twiml';

/**
 * ONLY module in the entire repository allowed to send raw control frames
 * over `voiceChannel.getWebsocket(conversationId)` (an internal TAC seam).
 * Keep `twilio-agent-connect` exact-pinned at `2.8.0` in package.json.
 */

export interface VoiceConfigPayload {
  type: 'config';
  language: {
    code: 'current';
    ttsProvider: 'Google' | 'Amazon';
    voice: string;
  };
  session?: {
    speechTimeout: 'auto' | number;
    eotThreshold: number;
    partialPrompts: boolean;
    interruptSensitivity: 'low' | 'medium' | 'high';
  };
}

export interface LanguageSwitchPayload {
  type: 'language';
  transcriptionLanguage: string;
  ttsLanguage: string;
}

/**
 * Builds a voice-only ConversationRelay `config` message.
 * CRITICAL (P0-2): NEVER include `conversationConfiguration` here — ConversationRelay
 * ignores `conversationId` if both are present, which unbinds Memory & interrupt history.
 */
export function buildVoiceConfigMessage(
  config: ServerConfig,
  persona: PersonaId,
  difficulty: Difficulty,
  language: CallLanguage = 'en',
): VoiceConfigPayload {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const { voice } = resolveVoiceForLanguage(config, persona, language);
  return {
    type: 'config',
    language: {
      code: 'current',
      ttsProvider: config.ttsProvider,
      voice,
    },
    session: {
      speechTimeout: diff.speechTimeout,
      eotThreshold: diff.eotThreshold,
      partialPrompts: diff.partialPrompts,
      interruptSensitivity: diff.interruptSensitivity,
    },
  };
}

export function buildLanguageSwitchMessage(
  language: CallLanguage,
  persona: PersonaId,
): LanguageSwitchPayload {
  const spec = PERSONA_SPECS[persona];
  const locale = language === 'fr' ? spec.frLocale : spec.ttsLocale;
  return {
    type: 'language',
    transcriptionLanguage: locale,
    ttsLanguage: locale,
  };
}

export function sendVoiceConfigSwap(
  ws: WebSocket | null,
  config: ServerConfig,
  persona: PersonaId,
  difficulty: Difficulty,
  language: CallLanguage = 'en',
): boolean {
  if (!config.crMidcallVoiceSwitch || !ws || ws.readyState !== ws.OPEN) {
    return false;
  }
  const payload = buildVoiceConfigMessage(config, persona, difficulty, language);
  ws.send(JSON.stringify(payload));
  return true;
}

/**
 * Switches both spoken/transcribed language (when changed) AND persona voice mid-call.
 */
export function sendLanguageAndVoiceSwap(
  ws: WebSocket | null,
  config: ServerConfig,
  persona: PersonaId,
  difficulty: Difficulty,
  targetLanguage: CallLanguage,
  previousLanguage: CallLanguage,
): boolean {
  if (!config.crMidcallVoiceSwitch || !ws || ws.readyState !== ws.OPEN) {
    return false;
  }
  if (targetLanguage !== previousLanguage) {
    const langMsg = buildLanguageSwitchMessage(targetLanguage, persona);
    ws.send(JSON.stringify(langMsg));
  }
  return sendVoiceConfigSwap(ws, config, persona, difficulty, targetLanguage);
}

/**
 * L2 Fallback: If `[SPIKE-1]` reveals mid-call WS `config` does not switch voices
 * cleanly or unbinds `conversationId`, issue a REST Calls.update() with this TwiML.
 */
export function buildRedirectFallbackTwiml(params: {
  wssUrl: string;
  ttsProvider: 'Google' | 'Amazon';
  voice: string;
  language: string;
  wsToken: string;
  persona: PersonaId;
}): string {
  const escape = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    '  <Connect>',
    `    <ConversationRelay url="${escape(params.wssUrl)}" ttsProvider="${escape(params.ttsProvider)}" voice="${escape(params.voice)}" language="${escape(params.language)}" interruptible="speech">`,
    `      <Parameter name="token" value="${escape(params.wsToken)}" />`,
    `      <Parameter name="persona" value="${escape(params.persona)}" />`,
    '    </ConversationRelay>',
    '  </Connect>',
    '</Response>',
  ].join('\n');
}

/**
 * Holds the persona's opening LLM tokens until either `config-updated` ack arrives
 * or `timeoutMs` elapses (default 400ms), preventing the Switchboard voice from
 * speaking the persona's first sentence.
 */
export class VoiceSwapBuffer {
  private readonly chunks: string[] = [];
  private acked = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly flushFn: (chunks: string[], reason: 'ack' | 'timeout') => void;

  constructor(
    flushFn: (chunks: string[], reason: 'ack' | 'timeout') => void,
    private readonly timeoutMs = 400,
  ) {
    this.flushFn = flushFn;
  }

  start(): void {
    if (this.acked || this.timer) return;
    this.timer = setTimeout(() => this.release('timeout'), this.timeoutMs);
    this.timer.unref();
  }

  push(token: string): void {
    if (this.acked) {
      this.flushFn([token], 'ack');
      return;
    }
    this.chunks.push(token);
  }

  ack(): void {
    this.release('ack');
  }

  isReleased(): boolean {
    return this.acked;
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.chunks.length = 0;
  }

  private release(reason: 'ack' | 'timeout'): void {
    if (this.acked) return;
    this.acked = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.chunks.length > 0) {
      const pending = this.chunks.splice(0, this.chunks.length);
      this.flushFn(pending, reason);
    }
  }
}
