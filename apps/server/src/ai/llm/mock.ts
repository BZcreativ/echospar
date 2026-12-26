import type { EvaluateTurnRequest, LLMProvider, StreamTurnRequest, TurnEval } from '@echospar/shared';

const MOCK_REPLIES_EN: Record<StreamTurnRequest['persona'], string[]> = {
  switchboard: ['Patching you straight through—stand by for cross-examination.'],
  curie: [
    'That sounds like a textbook phrase. Explain the physical mechanism to me as if I were twelve.',
    'That analogy breaks under pressure. What measurable result would actually falsify your hypothesis?',
    'Your evidence still needs weight. Give me one concrete experimental number or case.',
  ],
  socrates: [
    'You assume everyone agrees on that definition. What makes you certain that premise is true?',
    'Suppose I believed the opposite of what you just said. How would you show me I am wrong?',
    'An interesting assertion, yet you gave no reason. How would you prove it to a skeptic?',
  ],
  investor: [
    'Enough about the vision. What stops a well-funded incumbent from copying your distribution next quarter?',
    'Let us talk unit economics. What does it cost you to win one customer, and how fast do you earn it back?',
    'Give me real customer proof—how many paying users switched from a competitor in the last 30 days?',
  ],
};

const MOCK_REPLIES_FR: Record<StreamTurnRequest['persona'], string[]> = {
  switchboard: ['Je vous passe la ligne — préparez votre défense.'],
  curie: [
    'Cela ressemble à une phrase de manuel. Expliquez-moi le mécanisme physique comme si j’avais douze ans.',
    'Passons à la preuve. Quel résultat expérimental montrerait que votre hypothèse est fausse ?',
    'Restons concrets. Donnez-moi un chiffre ou un cas précis qui soutient votre idée.',
  ],
  socrates: [
    'Vous supposez que cette définition est évidente. Qu’est-ce qui vous en rend certain ?',
    'Supposons que je croie exactement le contraire. Comment me montreriez-vous que j’ai tort ?',
    'Vous affirmez beaucoup. Quelle raison donneriez-vous à quelqu’un qui doute ?',
  ],
  investor: [
    'Assez parlé de la vision. Qu’est-ce qui empêche un concurrent bien financé de vous copier dès le trimestre prochain ?',
    'Parlons chiffres. Combien vous coûte un nouveau client, et en combien de temps est-il rentable ?',
    'Je veux des preuves. Combien de clients paient aujourd’hui, et combien sont restés le mois dernier ?',
  ],
};

function chunkWords(text: string): string[] {
  return text.split(/(\s+)/).filter(Boolean);
}

export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';
  private turnCounters = new Map<string, number>();

  async *streamTurn(req: StreamTurnRequest): AsyncIterable<string> {
    const isFrench = req.systemPrompt.includes('LANGUAGE: Reply strictly in natural spoken French');
    const table = isFrench ? MOCK_REPLIES_FR : MOCK_REPLIES_EN;
    const key = `${req.persona}:${isFrench ? 'fr' : 'en'}`;
    const options = table[req.persona];
    const idx = this.turnCounters.get(key) ?? 0;
    this.turnCounters.set(key, idx + 1);

    let reply = options[idx % options.length] ?? 'Defend that claim with concrete evidence.';
    if (req.systemPrompt.includes('REMATCH CONTEXT') && idx === 0) {
      reply = isFrench
        ? `La dernière fois, votre plus grande faille était restée sans réponse. ${reply}`
        : `Before we move on—last time you left your biggest gap unresolved. ${reply}`;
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
    const hasCausal =
      /\b(because|therefore|measured|tested|customers?|data|revenue|margin|proof|experiment|pilot|car|donc|mesuré|testé|clients?|données|preuve|millikelvin|cycles?)\b/i.test(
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
