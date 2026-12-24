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

export interface SpeakerChoice {
  persona: PersonaId;
  language: CallLanguage;
}

/**
 * Switches the locale (when it changes, including en-GB to en-US) AND the persona voice mid-call.
 */
export function sendLanguageAndVoiceSwap(
  ws: WebSocket | null,
  config: ServerConfig,
  difficulty: Difficulty,
  previous: SpeakerChoice,
  next: SpeakerChoice,
): boolean {
  if (!config.crMidcallVoiceSwitch || !ws || ws.readyState !== ws.OPEN) {
    return false;
  }
  const previousLocale = resolveVoiceForLanguage(config, previous.persona, previous.language).locale;
  const nextLocale = resolveVoiceForLanguage(config, next.persona, next.language).locale;
  if (nextLocale !== previousLocale) {
    ws.send(JSON.stringify(buildLanguageSwitchMessage(next.language, next.persona)));
  }
  return sendVoiceConfigSwap(ws, config, next.persona, difficulty, next.language);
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

export interface RelayFrameHandlers {
  onSetup?: (callSid: string, from: string | undefined) => void;
  onConfigUpdated?: () => void;
  onAgentSpeaking?: (on: boolean) => void;
  onCallerSpeaking?: (on: boolean) => void;
  /** An unfinished transcript: the caller is mid-sentence. */
  onPartialPrompt?: () => void;
  onFinalPrompt?: () => void;
  onError?: (description: string) => void;
}

/** Logs Twilio's `info` frames as received: the JSON of `speaker-events` is not documented. */
export function logInfoFrames(ws: WebSocket): void {
  ws.on('message', (data) => {
    const raw = data.toString();
    if (/"type"\s*:\s*"info"/.test(raw)) console.log(`[Relay] ${raw}`);
  });
}

/** Speaks a line on a socket TAC has not tied to a conversation yet. */
export function sendRawLine(ws: WebSocket, text: string): boolean {
  if (ws.readyState !== ws.OPEN) return false;
  ws.send(JSON.stringify({ type: 'text', token: text, last: true }));
  return true;
}

/**
 * TAC drops ConversationRelay's `info` and `error` frames, so watch the raw socket for them.
 * No reply waits on the ack: Twilio applies a new voice to the next text it receives, and
 * text sent earlier keeps the old voice.
 */
export function watchRelayFrames(
  ws: WebSocket | null,
  handlers: RelayFrameHandlers,
): void {
  ws?.on('message', (data) => {
    let frame: { type?: string; name?: string; value?: unknown; last?: boolean; callSid?: string; from?: string; description?: string };
    try {
      frame = JSON.parse(data.toString()) as typeof frame;
    } catch {
      return;
    }
    if (frame.type === 'info' && frame.name === 'configUpdated') {
      handlers.onConfigUpdated?.();
    } else if (frame.type === 'info' && frame.name === 'agentSpeaking') {
      handlers.onAgentSpeaking?.(frame.value === 'on');
    } else if (frame.type === 'info' && frame.name === 'clientSpeaking') {
      handlers.onCallerSpeaking?.(frame.value === 'on');
    } else if (frame.type === 'prompt') {
      if (frame.last === false) handlers.onPartialPrompt?.();
      else handlers.onFinalPrompt?.();
    } else if (frame.type === 'setup' && frame.callSid) {
      handlers.onSetup?.(frame.callSid, frame.from);
    } else if (frame.type === 'error') {
      handlers.onError?.(frame.description ?? 'unknown ConversationRelay error');
    }
  });
}
