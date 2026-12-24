import { config as loadDotenv } from 'dotenv';
import type { PersonaId } from '@echospar/shared';

loadDotenv({ path: new URL('../../../.env', import.meta.url) });

/**
 * Voices from Twilio's current Google list
 * (https://www.twilio.com/docs/voice/twiml/say/text-speech). The Journey and Neural2-B names in
 * `packages/shared` are not on it, and that package is frozen, so the working defaults live here.
 */
const DEFAULT_VOICES: Record<PersonaId, { en: string; fr: string }> = {
  switchboard: { en: 'en-GB-Neural2-O', fr: 'fr-FR-Neural2-G' },
  curie: { en: 'en-GB-Chirp3-HD-Kore', fr: 'fr-FR-Chirp3-HD-Kore' },
  socrates: { en: 'en-GB-Chirp3-HD-Charon', fr: 'fr-FR-Chirp3-HD-Charon' },
  investor: { en: 'en-US-Chirp3-HD-Fenrir', fr: 'fr-FR-Chirp3-HD-Fenrir' },
};

export type LlmProviderName = 'mock' | 'openai' | 'gemini' | 'openrouter';
export type TacMode = 'relay-only' | 'memory';

export interface ServerConfig {
  port: number;
  host: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioApiKey: string;
  twilioApiSecret: string;
  twilioPhoneNumbers: string[];
  twilioVoicePublicDomain: string;
  twilioSyncServiceSid: string;
  twilioTwimlAppSid: string;
  twilioConversationConfigId: string;
  twilioIntelligenceServiceSid: string;
  tacMode: TacMode;
  crMidcallVoiceSwitch: boolean;
  smsEnabled: boolean;
  ciEnabled: boolean;
  safeMode: boolean;
  validateSignature: boolean;
  echoHashSalt: string;
  wsTokenSecret: string;
  maxCallDurationSeconds: number;
  maxConcurrentCalls: number;
  silenceTimeoutSeconds: number;
  relayDebug: boolean;
  maxCallsPerCallerHour: number;
  ttsProvider: 'Google' | 'Amazon';
  personaVoices: Record<PersonaId, string>;
  personaFrVoices: Record<PersonaId, string>;
  llmProvider: LlmProviderName;
  openaiApiKey: string;
  geminiApiKey: string;
  openrouterApiKey: string;
  llmModel: string;
  evalModel: string;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value === '1' || value.toLowerCase() === 'true';
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** The fallbacks are public in this repository, so production must bring its own secrets. */
function readSecret(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value && !value.startsWith('change-me')) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} must be set to a long random value in production`);
  }
  return devFallback;
}

export function loadServerConfig(): ServerConfig {
  const phoneList = (process.env.TWILIO_PHONE_NUMBERS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const ttsProvider = process.env.TTS_PROVIDER === 'Amazon' ? 'Amazon' : 'Google';
  const rawLlm = (process.env.LLM_PROVIDER ?? 'mock').toLowerCase();
  const llmProvider: LlmProviderName =
    rawLlm === 'openai' || rawLlm === 'gemini' || rawLlm === 'openrouter' ? rawLlm : 'mock';

  return {
    port: parsePositiveInt(process.env.PORT, 8000),
    host: process.env.HOST ?? '0.0.0.0',
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID ?? '',
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN ?? '',
    twilioApiKey: process.env.TWILIO_API_KEY ?? '',
    twilioApiSecret: process.env.TWILIO_API_SECRET ?? '',
    twilioPhoneNumbers: phoneList,
    twilioVoicePublicDomain: process.env.TWILIO_VOICE_PUBLIC_DOMAIN ?? 'localhost:8000',
    twilioSyncServiceSid: process.env.TWILIO_SYNC_SERVICE_SID ?? '',
    twilioTwimlAppSid: process.env.TWILIO_TWIML_APP_SID ?? '',
    twilioConversationConfigId: process.env.TWILIO_CONVERSATION_CONFIGURATION_ID ?? '',
    twilioIntelligenceServiceSid: process.env.TWILIO_INTELLIGENCE_SERVICE_SID ?? '',
    tacMode: process.env.TAC_MODE === 'memory' ? 'memory' : 'relay-only',
    crMidcallVoiceSwitch: parseBool(process.env.CR_MIDCALL_VOICE_SWITCH, true),
    smsEnabled: parseBool(process.env.SMS_ENABLED, false),
    ciEnabled: parseBool(process.env.CI_ENABLED, false),
    safeMode: parseBool(process.env.SAFE_MODE, false),
    validateSignature: parseBool(process.env.TWILIO_VALIDATE_SIGNATURE, false),
    echoHashSalt: readSecret('ECHO_HASH_SALT', 'dev-local-salt-replace-in-prod'),
    wsTokenSecret: readSecret('WS_TOKEN_SECRET', 'dev-ws-secret-replace-in-prod'),
    maxCallDurationSeconds: parsePositiveInt(process.env.MAX_CALL_DURATION_SECONDS, 300),
    silenceTimeoutSeconds: parsePositiveInt(process.env.SILENCE_TIMEOUT_SECONDS, 8),
    relayDebug: parseBool(process.env.RELAY_DEBUG, false),
    maxConcurrentCalls: parsePositiveInt(process.env.MAX_CONCURRENT_CALLS, 5),
    maxCallsPerCallerHour: parsePositiveInt(process.env.MAX_CALLS_PER_CALLER_HOUR, 10),
    ttsProvider,
    personaVoices: {
      switchboard: process.env.VOICE_SWITCHBOARD || DEFAULT_VOICES.switchboard.en,
      curie: process.env.VOICE_CURIE || DEFAULT_VOICES.curie.en,
      socrates: process.env.VOICE_SOCRATES || DEFAULT_VOICES.socrates.en,
      investor: process.env.VOICE_INVESTOR || DEFAULT_VOICES.investor.en,
    },
    personaFrVoices: {
      switchboard: process.env.VOICE_FR_SWITCHBOARD || DEFAULT_VOICES.switchboard.fr,
      curie: process.env.VOICE_FR_CURIE || DEFAULT_VOICES.curie.fr,
      socrates: process.env.VOICE_FR_SOCRATES || DEFAULT_VOICES.socrates.fr,
      investor: process.env.VOICE_FR_INVESTOR || DEFAULT_VOICES.investor.fr,
    },
    llmProvider,
    openaiApiKey: process.env.OPENAI_API_KEY ?? '',
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    openrouterApiKey: process.env.OPENROUTER_API_KEY ?? '',
    llmModel: process.env.LLM_MODEL ?? (llmProvider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite'),
    evalModel: process.env.EVAL_MODEL ?? (llmProvider === 'openai' ? 'gpt-4o-mini' : 'gemini-3.5-flash-lite'),
  };
}
