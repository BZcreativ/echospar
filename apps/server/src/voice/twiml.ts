import { DIFFICULTY_CONFIG, PERSONA_SPECS, type Difficulty, type PersonaId } from '@echospar/shared';
import type { ServerConfig } from '../config';

/**
 * Valid ConversationRelay TwiML options verified against TAC `RELAY_ATTR_FIELDS`
 * (`packages/core/src/channels/voice/conversation-relay/twiml.ts:38`).
 * Note: `turnDetection` does NOT exist on the strict Zod schema and must never be emitted.
 */
export interface RelayTwimlOptions {
  welcomeGreeting: string;
  welcomeGreetingInterruptible: 'any' | 'speech' | 'none';
  ttsProvider: 'Google' | 'Amazon';
  voice: string;
  language: string;
  speechTimeout: 'auto' | number;
  eotThreshold: number;
  partialPrompts: boolean;
  interruptible: 'any' | 'speech' | 'none';
  interruptSensitivity: 'low' | 'medium' | 'high';
  ignoreBackchannel: boolean;
  events?: string;
  intelligenceService?: string;
}

export function buildConversationRelayOptions(
  config: ServerConfig,
  persona: PersonaId,
  difficulty: Difficulty,
  welcomeGreeting?: string,
): RelayTwimlOptions {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const spec = PERSONA_SPECS[persona];
  const opts: RelayTwimlOptions = {
    welcomeGreeting: welcomeGreeting ?? spec.openerTemplate,
    welcomeGreetingInterruptible: 'speech',
    ttsProvider: config.ttsProvider,
    voice: config.personaVoices[persona],
    language: spec.ttsLocale,
    speechTimeout: diff.speechTimeout,
    eotThreshold: diff.eotThreshold,
    partialPrompts: diff.partialPrompts,
    interruptible: 'speech',
    interruptSensitivity: diff.interruptSensitivity,
    ignoreBackchannel: true,
  };

  if (config.crMidcallVoiceSwitch) {
    opts.events = 'config-updated';
  }

  if (config.ciEnabled && config.twilioIntelligenceServiceSid) {
    opts.intelligenceService = config.twilioIntelligenceServiceSid;
  }

  return opts;
}
