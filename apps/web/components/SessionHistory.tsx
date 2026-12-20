'use client';

import { PERSONA_SPECS, VERDICT_LABELS, type CallerHistory } from '@echospar/shared';

interface Props {
  history: CallerHistory;
}

export function SessionHistory({ history }: Props) {
  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        <span style={{ fontWeight: 600 }}>Recent Sessions (Twilio Sync Map)</span>
        <span className="muted mono" style={{ fontSize: '0.8rem' }}>
          Best: {history.bestStrength}/100 · Total: {history.totalSessions}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
        {history.sessions.map((s) => (
          <div
            key={s.sessionId}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.75rem',
              padding: '0.65rem 0.85rem',
              borderRadius: '10px',
              background: 'var(--surface-elevated)',
              border: '1px solid var(--border)',
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: '0.92rem' }}>
                {PERSONA_SPECS[s.persona].displayName}{' '}
                <span className="muted" style={{ fontWeight: 400 }}>
                  ({s.difficulty})
                </span>
              </div>
              <div className="muted" style={{ fontSize: '0.82rem' }}>{s.weakest_objection}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div className="mono" style={{ fontWeight: 700, color: 'var(--amber)' }}>
                {s.caseStrength}/100
              </div>
              <div className="muted" style={{ fontSize: '0.78rem' }}>{VERDICT_LABELS[s.verdict]}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
