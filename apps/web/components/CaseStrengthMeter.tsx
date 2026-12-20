'use client';

import type { CallState } from '@echospar/shared';

interface Props {
  smoothedStrength: number;
  state: CallState;
  evalDegraded: boolean;
  weakestObjection?: string;
}

export function CaseStrengthMeter({ smoothedStrength, state, evalDegraded, weakestObjection }: Props) {
  const color =
    smoothedStrength >= 75 ? 'var(--good)' : smoothedStrength >= 50 ? 'var(--warn)' : 'var(--bad)';

  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem' }}>
        <span style={{ fontWeight: 600 }}>Case Strength Meter (EMA)</span>
        <span className="pill">{state}</span>
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.6rem', marginBottom: '0.75rem' }}>
        <span className="mono" style={{ fontSize: '2.7rem', fontWeight: 700, color }}>
          {smoothedStrength}
        </span>
        <span className="muted">/ 100</span>
        {evalDegraded && <span className="pill pill-warn">estimating</span>}
      </div>

      <div className="meter-track">
        <div
          className="meter-fill"
          style={{ width: `${Math.max(0, Math.min(100, smoothedStrength))}%`, background: color }}
        />
      </div>

      {weakestObjection && (
        <p className="muted" style={{ fontSize: '0.88rem', marginTop: '0.9rem' }}>
          <strong style={{ color: 'var(--text)' }}>Open objection:</strong> {weakestObjection}
        </p>
      )}
    </div>
  );
}
