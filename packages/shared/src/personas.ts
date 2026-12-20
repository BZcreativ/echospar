import { z } from 'zod';

export const PersonaIdSchema = z.enum(['switchboard', 'curie', 'socrates', 'investor']);
export type PersonaId = z.infer<typeof PersonaIdSchema>;

export const SparringPersonaIdSchema = z.enum(['curie', 'socrates', 'investor']);
export type SparringPersonaId = z.infer<typeof SparringPersonaIdSchema>;

export const DifficultySchema = z.enum(['practice', 'pressure', 'ruthless']);
export type Difficulty = z.infer<typeof DifficultySchema>;

export interface PersonaSpec {
  id: PersonaId;
  displayName: string;
  domain: string;
  tagline: string;
  ttsProvider: 'Google' | 'Amazon';
  defaultVoice: string;
  ttsLocale: string;
  speakingStyle: 'brisk' | 'measured' | 'interrupting';
  maxSpokenSentences: number;
  signatureChallenge: string;
  openerTemplate: string;
}

/**
 * Default native Twilio ConversationRelay Google TTS voices (zero ElevenLabs account needed).
 * Supports SSML and optional mid-call multilingual switching (e.g. `fr-FR-Journey-*` per Devpost Resources).
 * Override at runtime via TTS_PROVIDER (Google | Amazon) and VOICE_SWITCHBOARD / VOICE_CURIE /
 * VOICE_SOCRATES / VOICE_INVESTOR.
 */
export const PERSONA_SPECS: Record<PersonaId, PersonaSpec> = {
  switchboard: {
    id: 'switchboard',
    displayName: 'The Switchboard',
    domain: 'Routing & Disclosure',
    tagline: 'Vintage operator routing callers into the sparring chamber.',
    ttsProvider: 'Google',
    defaultVoice: 'en-GB-Neural2-B',
    ttsLocale: 'en-GB',
    speakingStyle: 'brisk',
    maxSpokenSentences: 2,
    signatureChallenge: 'What are you defending today?',
    openerTemplate:
      "Welcome to EchoSpar's AI Switchboard. All voices here are AI, and we keep a brief note of your last call—say 'forget me' anytime. What are you defending today?",
  },
  curie: {
    id: 'curie',
    displayName: 'Professor Curie',
    domain: 'Academic / STEM Defense',
    tagline: 'Demands concrete mechanisms and plain-English analogies; rejects memorized jargon.',
    ttsProvider: 'Google',
    defaultVoice: 'en-GB-Journey-F',
    ttsLocale: 'en-GB',
    speakingStyle: 'measured',
    maxSpokenSentences: 3,
    signatureChallenge: 'You have repeated the theory. Now demonstrate that you understand it.',
    openerTemplate:
      'Professor Curie on the line. Strip away the buzzwords—explain the core mechanism in one clear sentence.',
  },
  socrates: {
    id: 'socrates',
    displayName: 'Socrates',
    domain: 'Debate / Critical Thinking',
    tagline: 'Uses short probing questions to expose hidden assumptions and contradictions.',
    ttsProvider: 'Google',
    defaultVoice: 'en-GB-Journey-D',
    ttsLocale: 'en-GB',
    speakingStyle: 'measured',
    maxSpokenSentences: 2,
    signatureChallenge: 'You say that is true. What makes you certain?',
    openerTemplate:
      'Socrates here. State the claim you believe is true—and we shall see if it survives a few simple questions.',
  },
  investor: {
    id: 'investor',
    displayName: 'The Investor',
    domain: 'Startup / Pitch Defense',
    tagline: 'Presses hard on unit economics, moat, and customer proof; cuts through vague vision.',
    ttsProvider: 'Google',
    defaultVoice: 'en-US-Journey-D',
    ttsLocale: 'en-US',
    speakingStyle: 'interrupting',
    maxSpokenSentences: 2,
    signatureChallenge: 'Enough about your vision. Why should I give you my money?',
    openerTemplate:
      'You have my attention for three minutes. Skip the mission statement—what problem costs your customers real money today?',
  },
};

export interface DifficultyConfig {
  eotThreshold: number;
  speechTimeout: 'auto' | number;
  partialPrompts: boolean;
  interruptSensitivity: 'low' | 'medium' | 'high';
  maxTurns: number;
  allowEarlyHangup: boolean;
}

/**
 * Turn-timing presets reconciled with the <=1.2s response target.
 * Note: `speechTimeout` is the universal silence threshold across STT providers;
 * `eotThreshold` and `partialPrompts` only take effect when using Deepgram `flux` STT.
 */
export const DIFFICULTY_CONFIG: Record<Difficulty, DifficultyConfig> = {
  practice: {
    eotThreshold: 0.85,
    speechTimeout: 'auto',
    partialPrompts: false,
    interruptSensitivity: 'low',
    maxTurns: 8,
    allowEarlyHangup: false,
  },
  pressure: {
    eotThreshold: 0.65,
    speechTimeout: 700,
    partialPrompts: true,
    interruptSensitivity: 'medium',
    maxTurns: 6,
    allowEarlyHangup: false,
  },
  ruthless: {
    eotThreshold: 0.5,
    speechTimeout: 600,
    partialPrompts: true,
    interruptSensitivity: 'high',
    maxTurns: 6,
    allowEarlyHangup: true,
  },
};
