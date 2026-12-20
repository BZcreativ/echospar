'use client';

import { computeVerdict, VERDICT_LABELS, type DimensionScores } from '@echospar/shared';

interface Props {
  scores: DimensionScores;
  turnIndex: number;
}

const LABELS: Array<{ key: keyof DimensionScores; label: string }> = [
  { key: 'clarity', label: 'Clarity' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'logic', label: 'Logic' },
  { key: 'resilience', label: 'Resilience' },
];

export function ScoreBreakdown({ scores, turnIndex }: Props) {
  const verdict = computeVerdict(scores);

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem' }}>
        <span style={{ fontWeight: 600 }}>4-Dimension Breakdown</span>
        <span className="pill">Turn {turnIndex}</span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
        {LABELS.map(({ key, label }) => {
          const val = scores[key];
          const color = val >= 75 ? 'var(--good)' : val >= 50 ? 'var(--warn)' : 'var(--bad)';
          return (
            <div key={key}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', marginBottom: '0.2rem' }}>
                <span>{label}</span>
                <span className="mono" style={{ color }}>{val}</span>
              </div>
              <div className="meter-track" style={{ height: '8px' }}>
                <div className="meter-fill" style={{ width: `${val}%`, background: color }} />
              </div>
            </div>
          );
        })}
      </div>

      <p className="muted" style={{ fontSize: '0.85rem', marginTop: '0.95rem' }}>
        Projected verdict: <strong style={{ color: 'var(--amber)' }}>{VERDICT_LABELS[verdict]}</strong>
      </p>
    </div>
  );
}
