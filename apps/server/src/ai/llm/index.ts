import type { LLMProvider } from '@echospar/shared';
import type { ServerConfig } from '../../config';
import { GeminiLLMProvider } from './gemini';
import { MockLLMProvider } from './mock';
import { OpenAILLMProvider } from './openai';

export function createLLMProvider(config: ServerConfig): LLMProvider {
  if (config.safeMode || config.llmProvider === 'mock') {
    return new MockLLMProvider();
  }
  if (config.llmProvider === 'openai') {
    if (!config.openaiApiKey) {
      console.warn('[LLM] OPENAI_API_KEY missing; falling back to MockLLMProvider');
      return new MockLLMProvider();
    }
    return new OpenAILLMProvider(config.openaiApiKey, config.llmModel, config.evalModel);
  }
  if (config.llmProvider === 'openrouter') {
    if (!config.openrouterApiKey) {
      console.warn('[LLM] OPENROUTER_API_KEY missing; falling back to MockLLMProvider');
      return new MockLLMProvider();
    }
    // OpenRouter names models `vendor/model`; a bare name is one of our Gemini defaults
    const slug = (model: string) => (model.includes('/') ? model : `google/${model}`);
    return new OpenAILLMProvider(
      config.openrouterApiKey,
      slug(config.llmModel),
      slug(config.evalModel),
      'openrouter',
      'https://openrouter.ai/api/v1',
    );
  }
  if (!config.geminiApiKey) {
    console.warn('[LLM] GEMINI_API_KEY missing; falling back to MockLLMProvider');
    return new MockLLMProvider();
  }
  return new GeminiLLMProvider(config.geminiApiKey, config.llmModel, config.evalModel);
}
