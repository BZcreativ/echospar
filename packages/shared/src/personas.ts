import { z } from 'zod';

export const PersonaIdSchema = z.enum(['switchboard', 'curie', 'socrates', 'investor']);
export type PersonaId = z.infer<typeof PersonaIdSchema>;

export const SparringPersonaIdSchema = z.enum(['curie', 'socrates', 'investor']);
export type SparringPersonaId = z.infer<typeof SparringPersonaIdSchema>;

export const DifficultySchema = z.enum(['practice', 'pressure', 'ruthless']);
export type Difficulty = z.infer<typeof DifficultySchema>;

export const CallLanguageSchema = z.enum(['en', 'fr']);
export type CallLanguage = z.infer<typeof CallLanguageSchema>;

export interface PersonaSpec {
  id: PersonaId;
  displayName: string;
  domain: string;
  tagline: string;
  ttsProvider: 'Google' | 'Amazon';
  defaultVoice: string;
  ttsLocale: string;
  frVoice: string;
  frLocale: string;
  speakingStyle: 'brisk' | 'measured' | 'interrupting';
  maxSpokenSentences: number;
  signatureChallenge: string;
  openerTemplate: string;
  frOpenerTemplate: string;
}

/**
 * Default native Twilio ConversationRelay Google TTS voices (zero ElevenLabs account needed).
 * Full EN + FR bilingual support (`+44` -> EN, `+33` -> FR, switchable mid-call).
 * Override at runtime via VOICE_* and VOICE_FR_* env vars.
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
    frVoice: 'fr-FR-Neural2-B',
    frLocale: 'fr-FR',
    speakingStyle: 'brisk',
    maxSpokenSentences: 2,
    signatureChallenge: 'What are you defending today?',
    openerTemplate:
      "Welcome to EchoSpar's AI Switchboard. All voices here are AI, and we keep a brief note of your last call—say 'forget me' anytime. What are you defending today?",
    frOpenerTemplate:
      "Bienvenue sur le standard IA d'EchoSpar. Toutes les voix sont générées par IA, et nous gardons une note de votre dernier appel — dites 'oublie-moi' à tout moment. Que défendez-vous aujourd'hui ?",
  },
  curie: {
    id: 'curie',
    displayName: 'Professor Curie',
    domain: 'Academic / STEM Defense',
    tagline: 'Demands concrete mechanisms and plain-English analogies; rejects memorized jargon.',
    ttsProvider: 'Google',
    defaultVoice: 'en-GB-Journey-F',
    ttsLocale: 'en-GB',
    frVoice: 'fr-FR-Journey-F',
    frLocale: 'fr-FR',
    speakingStyle: 'measured',
    maxSpokenSentences: 3,
    signatureChallenge: 'You have repeated the theory. Now demonstrate that you understand it.',
    openerTemplate:
      'Professor Curie on the line. Strip away the buzzwords—explain the core mechanism in one clear sentence.',
    frOpenerTemplate:
      'Professeure Curie en ligne. Oubliez le jargon — expliquez le mécanisme essentiel en une phrase claire.',
  },
  socrates: {
    id: 'socrates',
    displayName: 'Socrates',
    domain: 'Debate / Critical Thinking',
    tagline: 'Uses short probing questions to expose hidden assumptions and contradictions.',
    ttsProvider: 'Google',
    defaultVoice: 'en-GB-Journey-D',
    ttsLocale: 'en-GB',
    frVoice: 'fr-FR-Journey-D',
    frLocale: 'fr-FR',
    speakingStyle: 'measured',
    maxSpokenSentences: 2,
    signatureChallenge: 'You say that is true. What makes you certain?',
    openerTemplate:
      'Socrates here. State the claim you believe is true—and we shall see if it survives a few simple questions.',
    frOpenerTemplate:
      'Socrate à l’écoute. Énoncez ce que vous croyez vrai — voyons si cela résiste à quelques questions simples.',
  },
  investor: {
    id: 'investor',
    displayName: 'The Investor',
    domain: 'Startup / Pitch Defense',
    tagline: 'Presses hard on unit economics, moat, and customer proof; cuts through vague vision.',
    ttsProvider: 'Google',
    defaultVoice: 'en-US-Journey-D',
    ttsLocale: 'en-US',
    frVoice: 'fr-FR-Journey-D',
    frLocale: 'fr-FR',
    speakingStyle: 'interrupting',
    maxSpokenSentences: 2,
    signatureChallenge: 'Enough about your vision. Why should I give you my money?',
    openerTemplate:
      'You have my attention for three minutes. Skip the mission statement—what problem costs your customers real money today?',
    frOpenerTemplate:
      'Vous avez trois minutes. Passez la vision — quel problème coûte vraiment de l’argent à vos clients aujourd’hui ?',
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
