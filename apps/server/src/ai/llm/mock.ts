import type { EvaluateTurnRequest, LLMProvider, StreamTurnRequest, TurnEval } from '@echospar/shared';

const MOCK_REPLIES: Record<StreamTurnRequest['persona'], string[]> = {
  switchboard: [
    'Patching you straight through—stand by for cross-examination.',
  ],
  curie: [
    'You repeated the textbook phrase. Explain the physical mechanism to me as if I were twelve.',
    'That analogy breaks under pressure. What measurable result would actually falsify your hypothesis?',
    'Better, though your evidence is still thin. Give me one concrete experimental number or case.',
  ],
  socrates: [
    'You assume everyone agrees on that definition. What makes you certain that premise is true?',
    'That contradicts what you said a moment ago. Which claim are you willing to abandon?',
    'An interesting assertion, yet you gave no reason. How would you prove it to a skeptic?',
  ],
  investor: [
    'Enough about the vision. What stops a well-funded incumbent from copying your distribution next quarter?',
    'You still have not answered the unit economics question. What is your CAC relative to payback period?',
    'Give me real customer proof—how many paying users switched from a competitor in the last 30 days?',
  ],
};

function chunkWords(text: string): string[] {
  return text.split(/(\s+)/).filter(Boolean);
}

export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';
  private turnCounters = new Map<string, number>();

  async *streamTurn(req: StreamTurnRequest): AsyncIterable<string> {
    const options = MOCK_REPLIES[req.persona];
    const idx = this.turnCounters.get(req.persona) ?? 0;
    this.turnCounters.set(req.persona, idx + 1);

    let reply = options[idx % options.length] ?? 'Defend that claim with concrete evidence.';
    if (req.systemPrompt.includes('REMATCH CONTEXT') && idx === 0) {
      reply = `Before we move on—last time you left your biggest gap unresolved. ${reply}`;
    }

    for (const token of chunkWords(reply)) {
      if (req.signal.aborted) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      yield token;
    }
  }

  async evaluate(req: EvaluateTurnRequest): Promise<TurnEval> {
    const text = req.lastCallerTurn.trim();
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    const hasNumbers = /\d+%?|\$\d+/.test(text);
    const hasCausal = /\b(because|therefore|measured|tested|customers?|data|revenue|margin|proof|experiment|pilot)\b/i.test(
      text,
    );

    const clarity = Math.min(95, Math.max(30, 42 + Math.min(wordCount, 28) * 1.4));
    const evidence = Math.min(95, Math.max(25, 35 + (hasNumbers ? 28 : 0) + (hasCausal ? 16 : 0)));
    const logic = Math.min(95, Math.max(32, 46 + (hasCausal ? 24 : 0) + (wordCount > 12 ? 10 : 0)));
    const resilience = Math.min(95, Math.max(30, 44 + (wordCount > 15 ? 20 : 0) + (hasNumbers ? 12 : 0)));
    const caseStrength = Math.round((clarity + evidence + logic + resilience) / 4);

    const weaknessMap: Record<EvaluateTurnRequest['persona'], string> = {
      switchboard: 'State your core thesis clearly in one sentence.',
      curie: hasNumbers
        ? 'Mechanism is clearer; quantify the boundary condition where the theory fails.'
        : 'Repeated the theory without a concrete mechanism or measurable evidence.',
      socrates: hasCausal
        ? 'Defended one premise; examine the hidden assumption underneath it.'
        : 'Asserted a claim without defining the core term or justifying certainty.',
      investor: hasNumbers
        ? 'Stronger economics; still need proof of a defensible distribution moat.'
        : 'Pivoted to vision without unit economics, CAC, or paying customer proof.',
    };

    return {
      turn_index: req.turnIndex,
      scores: {
        clarity: Math.round(clarity),
        evidence: Math.round(evidence),
        logic: Math.round(logic),
        resilience: Math.round(resilience),
      },
      case_strength: caseStrength,
      weakest_objection: weaknessMap[req.persona],
      evidence_quote: text.slice(0, 140) || 'No substantive answer recorded.',
      warning_flag: wordCount < 4,
    };
  }
}
