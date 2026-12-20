import type { TurnEval } from './evaluation';
import type { PersonaId } from './personas';
import type { ChatTurn } from './state';

export interface StreamTurnRequest {
  persona: PersonaId;
  systemPrompt: string;
  history: ChatTurn[];
  maxSentences: number;
  signal: AbortSignal;
}

export interface EvaluateTurnRequest {
  persona: PersonaId;
  transcript: ChatTurn[];
  lastCallerTurn: string;
  turnIndex: number;
  priorWeaknesses: string[];
}

export interface LLMProvider {
  readonly name: string;
  streamTurn(req: StreamTurnRequest): AsyncIterable<string>;
  evaluate(req: EvaluateTurnRequest): Promise<TurnEval>;
}
