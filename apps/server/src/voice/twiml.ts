import {
  DIFFICULTY_CONFIG,
  PERSONA_SPECS,
  type CallLanguage,
  type Difficulty,
  type PersonaId,
} from '@echospar/shared';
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
  languages?: Array<{ code: string; ttsProvider: 'Google' | 'Amazon'; voice: string }>;
}

/**
 * Detects initial call language from the dialed Twilio number:
 * French (`+33` / `0033`) -> `'fr'`, UK (`+44`) & default -> `'en'`.
 */
export function detectInitialLanguage(to: string | undefined): CallLanguage {
  if (!to) return 'en';
  const compact = to.trim().replace(/[^\d+]/g, '');
  if (compact.startsWith('+33') || compact.startsWith('0033')) {
    return 'fr';
  }
  return 'en';
}

export function resolveVoiceForLanguage(
  config: ServerConfig,
  persona: PersonaId,
  language: CallLanguage,
): { voice: string; locale: string } {
  const spec = PERSONA_SPECS[persona];
  if (language === 'fr') {
    return {
      voice: config.personaFrVoices[persona],
      locale: spec.frLocale,
    };
  }
  return {
    voice: config.personaVoices[persona],
    locale: spec.ttsLocale,
  };
}

export function buildConversationRelayOptions(
  config: ServerConfig,
  persona: PersonaId,
  difficulty: Difficulty,
  welcomeGreeting?: string,
  language: CallLanguage = 'en',
): RelayTwimlOptions {
  const diff = DIFFICULTY_CONFIG[difficulty];
  const spec = PERSONA_SPECS[persona];
  const voiceChoice = resolveVoiceForLanguage(config, persona, language);
  const defaultOpener = language === 'fr' ? spec.frOpenerTemplate : spec.openerTemplate;

  const opts: RelayTwimlOptions = {
    welcomeGreeting: welcomeGreeting ?? defaultOpener,
    welcomeGreetingInterruptible: 'speech',
    ttsProvider: config.ttsProvider,
    voice: voiceChoice.voice,
    language: voiceChoice.locale,
    speechTimeout: diff.speechTimeout,
    eotThreshold: diff.eotThreshold,
    partialPrompts: diff.partialPrompts,
    interruptible: 'speech',
    interruptSensitivity: diff.interruptSensitivity,
    ignoreBackchannel: true,
    events: 'speaker-events',
  };

  if (config.crMidcallVoiceSwitch) {
    opts.events = 'speaker-events config-updated';
    // ConversationRelay refuses a mid-call switch to a language it was not given at call start
    const locales = new Map<string, string>();
    for (const id of Object.keys(PERSONA_SPECS) as PersonaId[]) {
      for (const lang of ['en', 'fr'] as const) {
        const choice = resolveVoiceForLanguage(config, id, lang);
        if (choice.locale !== voiceChoice.locale && !locales.has(choice.locale)) {
          locales.set(choice.locale, choice.voice);
        }
      }
    }
    opts.languages = [...locales].map(([code, voice]) => ({
      code,
      ttsProvider: config.ttsProvider,
      voice,
    }));
  }

  if (config.ciEnabled && config.twilioIntelligenceServiceSid) {
    opts.intelligenceService = config.twilioIntelligenceServiceSid;
  }

  return opts;
}
