import {
  PERSONA_SPECS,
  VERDICT_LABELS,
  type CallLanguage,
  type CallerSessionSummary,
  type Verdict,
} from '@echospar/shared';

const VERDICT_LABELS_FR: Record<Verdict, string> = {
  convincing: 'Convaincant',
  promising: 'Prometteur mais incomplet',
  not_yet_convincing: 'Pas encore convaincant',
};

export function formatSmsDebrief(
  summary: CallerSessionSummary,
  language: CallLanguage = 'en',
  canReply = false,
): string {
  const persona = PERSONA_SPECS[summary.persona].displayName;
  const { clarity, evidence, logic, resilience } = summary.scores;

  if (language === 'fr') {
    const verdict = VERDICT_LABELS_FR[summary.verdict];
    return [
      `Débrief EchoSpar (${persona}) : ${verdict} (${summary.caseStrength}/100)`,
      `Clarté ${clarity} | Preuves ${evidence} | Logique ${logic} | Résilience ${resilience}`,
      `Point faible : ${summary.weakest_objection}`,
      canReply ? 'Répondez REMATCH pour préparer votre revanche.' : 'Rappelez pour votre revanche.',
    ].join('\n');
  }

  const verdict = VERDICT_LABELS[summary.verdict];
  return [
    `EchoSpar Debrief (${persona}): ${verdict} (${summary.caseStrength}/100)`,
    `Clarity ${clarity} | Evidence ${evidence} | Logic ${logic} | Resilience ${resilience}`,
    `Weakest point: ${summary.weakest_objection}`,
    canReply ? 'Reply REMATCH to sharpen your defense.' : 'Call back for your rematch.',
  ].join('\n');
}
