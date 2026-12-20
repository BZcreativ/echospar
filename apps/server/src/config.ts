import { config as loadDotenv } from 'dotenv';
import { PERSONA_SPECS, type PersonaId } from '@echospar/shared';

loadDotenv({ path: new URL('../../../.env', import.meta.url) });

export type LlmProviderName = 'mock' | 'openai' | 'gemini';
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
  maxCallsPerCallerHour: number;
  ttsProvider: 'Google' | 'Amazon';
  personaVoices: Record<PersonaId, string>;
  personaFrVoices: Record<PersonaId, string>;
  llmProvider: LlmProviderName;
  openaiApiKey: string;
  geminiApiKey: string;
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

export function loadServerConfig(): ServerConfig {
  const phoneList = (process.env.TWILIO_PHONE_NUMBERS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const ttsProvider = process.env.TTS_PROVIDER === 'Amazon' ? 'Amazon' : 'Google';
  const rawLlm = (process.env.LLM_PROVIDER ?? 'mock').toLowerCase();
  const llmProvider: LlmProviderName =
    rawLlm === 'openai' || rawLlm === 'gemini' ? rawLlm : 'mock';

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
    echoHashSalt: process.env.ECHO_HASH_SALT ?? 'dev-local-salt-replace-in-prod',
    wsTokenSecret: process.env.WS_TOKEN_SECRET ?? 'dev-ws-secret-replace-in-prod',
    maxCallDurationSeconds: parsePositiveInt(process.env.MAX_CALL_DURATION_SECONDS, 300),
    maxConcurrentCalls: parsePositiveInt(process.env.MAX_CONCURRENT_CALLS, 5),
    maxCallsPerCallerHour: parsePositiveInt(process.env.MAX_CALLS_PER_CALLER_HOUR, 10),
    ttsProvider,
    personaVoices: {
      switchboard: process.env.VOICE_SWITCHBOARD || PERSONA_SPECS.switchboard.defaultVoice,
      curie: process.env.VOICE_CURIE || PERSONA_SPECS.curie.defaultVoice,
      socrates: process.env.VOICE_SOCRATES || PERSONA_SPECS.socrates.defaultVoice,
      investor: process.env.VOICE_INVESTOR || PERSONA_SPECS.investor.defaultVoice,
    },
    personaFrVoices: {
      switchboard: process.env.VOICE_FR_SWITCHBOARD || PERSONA_SPECS.switchboard.frVoice,
      curie: process.env.VOICE_FR_CURIE || PERSONA_SPECS.curie.frVoice,
      socrates: process.env.VOICE_FR_SOCRATES || PERSONA_SPECS.socrates.frVoice,
      investor: process.env.VOICE_FR_INVESTOR || PERSONA_SPECS.investor.frVoice,
    },
    llmProvider,
    openaiApiKey: process.env.OPENAI_API_KEY ?? '',
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    llmModel: process.env.LLM_MODEL ?? (llmProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'),
    evalModel: process.env.EVAL_MODEL ?? (llmProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'),
  };
}
