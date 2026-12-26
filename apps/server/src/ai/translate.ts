import type { LLMProvider } from '@echospar/shared';
import { FRENCH_TRANSLATION_SYSTEM_PROMPT } from './prompts';

/** `weakest_objection` is at most 280 characters; anything far longer is not a translation of it. */
const MAX_TRANSLATION_CHARS = 420;

/**
 * Translates one evaluator note for a French text. Returns the English original on any failure,
 * and gives up quickly because the call is only hung up once the text has gone out.
 */
export async function translateToFrench(llm: LLMProvider, text: string, timeoutMs = 3000): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    let reply = '';
    for await (const token of llm.streamTurn({
      persona: 'switchboard',
      systemPrompt: FRENCH_TRANSLATION_SYSTEM_PROMPT,
      history: [{ role: 'user', content: text, status: 'completed' }],
      maxSentences: 2,
      signal,
    })) {
      reply += token;
    }
    // Providers can end the stream quietly on abort, which would leave half a sentence
    signal.throwIfAborted();
    const translated = reply
      .replace(/\s+/g, ' ')
      // The model sometimes drops an elision's apostrophe: "l effort"
      .replace(/(?<!\p{L})([cdjlmnst]|[Qq]u) (?=[aeiouyhàâéèêëîïôœ])/gu, "$1'")
      .trim();
    if (!translated || translated.length > MAX_TRANSLATION_CHARS) {
      throw new Error(`unusable translation (${translated.length} characters)`);
    }
    return translated;
  } catch (err) {
    console.warn('[translateToFrench] sending the English original:', err);
    return text;
  }
}
