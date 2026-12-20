import { MemoryPromptBuilder, type ConversationSession, type TACMemoryResponse } from 'twilio-agent-connect';
import type { CallLanguage, Difficulty, PersonaId } from '@echospar/shared';
import { buildPersonaSystemPrompt } from './prompts';

/**
 * Composes persona system instructions with both Twilio Conversation Memory
 * (`memoryMode: 'once'` on Voice, `'always'` on SMS) and deterministic Sync
 * `priorWeakness` so rematches always open on the caller's exact unresolved gap.
 */
export function composePromptWithMemory(params: {
  persona: PersonaId;
  difficulty: Difficulty;
  language?: CallLanguage;
  topic?: string;
  priorWeakness?: string;
  memory?: TACMemoryResponse;
  session?: ConversationSession;
}): string {
  const basePrompt = buildPersonaSystemPrompt({
    persona: params.persona,
    difficulty: params.difficulty,
    language: params.language,
    topic: params.topic,
    priorWeakness: params.priorWeakness,
  });

  if (params.memory || params.session) {
    return MemoryPromptBuilder.compose(basePrompt, params.memory, params.session);
  }
  return basePrompt;
}
