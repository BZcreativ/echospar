import { PERSONA_SPECS, VERDICT_LABELS, type CallerSessionSummary } from '@echospar/shared';

export function formatSmsDebrief(summary: CallerSessionSummary): string {
  const persona = PERSONA_SPECS[summary.persona].displayName;
  const verdict = VERDICT_LABELS[summary.verdict];
  const { clarity, evidence, logic, resilience } = summary.scores;
  return [
    `EchoSpar Debrief (${persona}): ${verdict} (${summary.caseStrength}/100)`,
    `Clarity ${clarity} | Evidence ${evidence} | Logic ${logic} | Resilience ${resilience}`,
    `Weakest point: ${summary.weakest_objection}`,
    'Reply REMATCH to sharpen your defense.',
  ].join('\n');
}
